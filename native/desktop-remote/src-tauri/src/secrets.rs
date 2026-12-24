//! The keys of the server on this computer, in `secrets.bin`. The file and its format come from the Electron version:
//! JSON that Chromium has encrypted with a key from the system.

use std::{
    error::Error,
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::Path,
};

use base64::prelude::{BASE64_URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};

type Result<T = ()> = std::result::Result<T, Box<dyn Error + Send + Sync>>;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Secrets {
    /// For the sessions.
    pub auth_secret: String,
    /// For the API keys in the database.
    pub encryption_secret: String,
    /// For signing in.
    pub admin_password: String,
}

/// Reads the keys, or makes new ones for a new database. `folder` is where the settings are.
pub async fn load_or_create(folder: &Path) -> Result<Secrets> {
    let path = folder.join("local/secrets.bin");
    match fs::read(&path) {
        Ok(data) => {
            let secrets = system::decrypt(&data, folder).await.and_then(|text| Ok(serde_json::from_slice(&text)?));
            return secrets.map_err(|error| format!("The keys of your local data cannot be read: {error}.").into());
        }
        Err(error) if error.kind() != ErrorKind::NotFound => return Err(error.into()),
        Err(_) => {}
    }
    // Nothing that the old keys protect could be read with new ones.
    if fs::exists(folder.join("local/pika-chat.db"))? {
        return Err(format!("The keys of your local data are missing: {}", path.display()).into());
    }
    let secrets = Secrets {
        auth_secret: BASE64_URL_SAFE_NO_PAD.encode(random::<32>()?),
        encryption_secret: BASE64_URL_SAFE_NO_PAD.encode(random::<32>()?),
        admin_password: BASE64_URL_SAFE_NO_PAD.encode(random::<24>()?),
    };
    let data = system::encrypt(&serde_json::to_vec(&secrets)?).await?;
    let mut options = OpenOptions::new();
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let draft = path.with_extension("tmp");
    options.write(true).create(true).truncate(true).open(&draft)?.write_all(&data)?;
    fs::rename(draft, path)?;
    Ok(secrets)
}

fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes)?;
    Ok(bytes)
}

/// AES-128-CBC. Three characters before the encrypted text tell where the password comes from.
#[cfg(unix)]
mod system {
    use std::path::Path;

    use aes::Aes128;
    use base64::prelude::{BASE64_STANDARD, Engine};
    use cbc::{
        Decryptor, Encryptor,
        cipher::{BlockModeDecrypt, BlockModeEncrypt, KeyIvInit, block_padding::Pkcs7},
    };
    use pbkdf2::pbkdf2_hmac_array;
    use sha1::Sha1;

    use super::{Result, random};
    use crate::config::ELECTRON_NAME;

    const FROM_KEYRING: &[u8] = if cfg!(target_os = "macos") { b"v10" } else { b"v11" };
    /// Without a keyring on Linux. The password is no secret, so that only its permissions protect the file.
    const WELL_KNOWN: &[u8] = b"v10";
    const WELL_KNOWN_PASSWORD: &[u8] = b"peanuts";
    const ROUNDS: u32 = if cfg!(target_os = "macos") { 1003 } else { 1 };
    const IV: [u8; 16] = [b' '; 16];

    pub async fn decrypt(data: &[u8], _: &Path) -> Result<Vec<u8>> {
        let (version, text) = data.split_at_checked(3).ok_or("the file is damaged")?;
        if version == FROM_KEYRING {
            let password = password(false).await?.ok_or("there is no keyring")?;
            return open(text, &password);
        }
        if version == WELL_KNOWN { open(text, WELL_KNOWN_PASSWORD) } else { Err("the file is damaged".into()) }
    }

    pub async fn encrypt(text: &[u8]) -> Result<Vec<u8>> {
        let password = password(true).await?;
        let version = if password.is_some() { FROM_KEYRING } else { WELL_KNOWN };
        let key = key(password.as_deref().unwrap_or(WELL_KNOWN_PASSWORD));
        let text = Encryptor::<Aes128>::new(&key.into(), &IV.into()).encrypt_padded_vec::<Pkcs7>(text);
        Ok([version, &text].concat())
    }

    pub(super) fn open(text: &[u8], password: &[u8]) -> Result<Vec<u8>> {
        let decryptor = Decryptor::<Aes128>::new(&key(password).into(), &IV.into());
        Ok(decryptor.decrypt_padded_vec::<Pkcs7>(text).map_err(|_| "the file is damaged, or belongs to another key")?)
    }

    fn key(password: &[u8]) -> [u8; 16] {
        pbkdf2_hmac_array::<Sha1, 16>(password, b"saltysalt", ROUNDS)
    }

    fn new_password() -> Result<Vec<u8>> {
        Ok(BASE64_STANDARD.encode(random::<16>()?).into_bytes())
    }

    /// The one that the Electron version has put into the keyring, or a new one in the same place. None without a
    /// keyring.
    #[cfg(target_os = "linux")]
    async fn password(may_create: bool) -> Result<Option<Vec<u8>>> {
        use std::collections::HashMap;

        use secret_service::{EncryptionType, Error, SecretService};

        // The tests leave the user's keyring alone.
        if cfg!(test) {
            return Ok(None);
        }
        let service = match SecretService::connect(EncryptionType::Dh).await {
            Err(Error::Unavailable) => return Ok(None),
            Err(Error::Zbus(zbus::Error::MethodError(name, ..)))
                if name == "org.freedesktop.DBus.Error.ServiceUnknown" =>
            {
                return Ok(None);
            }
            service => service?,
        };
        let collection = match service.get_default_collection().await {
            Err(Error::NoResult) if may_create => service.create_collection("Default keyring", "default").await?,
            collection => collection?,
        };
        // While it is locked, some keyrings do not find anything in it.
        if collection.is_locked().await? {
            collection.unlock().await?;
        }
        let mut found = service.search_items(HashMap::from([("application", ELECTRON_NAME)])).await?;
        // KeePassXC locks every single item until the user agrees. Otherwise a locked one is in another collection.
        if let Some(item) = found.unlocked.pop().or_else(|| found.locked.pop()) {
            if item.is_locked().await? {
                item.unlock().await?;
            }
            return Ok(Some(item.get_secret().await?));
        }
        if !may_create {
            return Err("the keyring does not have their password".into());
        }
        let password = new_password()?;
        let attributes =
            HashMap::from([("application", ELECTRON_NAME), ("xdg:schema", "chrome_libsecret_os_crypt_password_v2")]);
        let label = format!("{ELECTRON_NAME} Safe Storage");
        collection.create_item(&label, attributes, &password, false, "text/plain").await?;
        Ok(Some(password))
    }

    /// The one that the Electron version has put into the keychain, or a new one in the same place.
    #[cfg(target_os = "macos")]
    async fn password(may_create: bool) -> Result<Option<Vec<u8>>> {
        use security_framework::passwords::{get_generic_password, set_generic_password};

        /// `errSecItemNotFound`
        const NOT_FOUND: i32 = -25300;

        // The system may ask the user first.
        let password = tauri::async_runtime::spawn_blocking(move || {
            let service = format!("{ELECTRON_NAME} Safe Storage");
            match get_generic_password(&service, ELECTRON_NAME) {
                Err(error) if may_create && error.code() == NOT_FOUND => {
                    let password = new_password()?;
                    set_generic_password(&service, ELECTRON_NAME, &password)?;
                    Ok(password)
                }
                password => Result::Ok(password?),
            }
        });
        Ok(Some(password.await??))
    }
}

/// The Electron version writes `v10` and encrypts with AES-256-GCM, for which its file `Local State` has the key, which
/// in turn is protected by Windows. New files leave out that detour.
#[cfg(windows)]
mod system {
    use std::{fs, path::Path, slice};

    use aes_gcm::{Aes256Gcm, KeyInit, aead::Aead};
    use base64::prelude::{BASE64_STANDARD, Engine};
    use serde_json::Value;
    use windows::{
        Win32::{
            Foundation::{HLOCAL, LocalFree},
            Security::Cryptography::{CRYPT_INTEGER_BLOB, CryptProtectData, CryptUnprotectData},
        },
        core::PCWSTR,
    };

    use super::Result;

    pub async fn decrypt(data: &[u8], folder: &Path) -> Result<Vec<u8>> {
        let Some(data) = data.strip_prefix(b"v10") else { return unprotect(data) };
        let state: Value = serde_json::from_slice(&fs::read(folder.join("Local State"))?)?;
        let key = state["os_crypt"]["encrypted_key"].as_str().ok_or("Local State has no key")?;
        let key = unprotect(BASE64_STANDARD.decode(key)?.strip_prefix(b"DPAPI").ok_or("Local State has no key")?)?;
        let (nonce, text) = data.split_first_chunk::<12>().ok_or("the file is damaged")?;
        let text = Aes256Gcm::new_from_slice(&key)?.decrypt(nonce.into(), text);
        Ok(text.map_err(|_| "the file is damaged, or belongs to another key")?)
    }

    pub async fn encrypt(text: &[u8]) -> Result<Vec<u8>> {
        protect(text)
    }

    pub(super) fn protect(data: &[u8]) -> Result<Vec<u8>> {
        convert(data, |data, result| unsafe { CryptProtectData(data, PCWSTR::null(), None, None, None, 0, result) })
    }

    fn unprotect(data: &[u8]) -> Result<Vec<u8>> {
        convert(data, |data, result| unsafe { CryptUnprotectData(data, None, None, None, None, 0, result) })
    }

    /// Windows allocates the result, and leaves freeing it to us.
    fn convert(
        data: &[u8],
        call: impl FnOnce(&CRYPT_INTEGER_BLOB, &mut CRYPT_INTEGER_BLOB) -> windows::core::Result<()>,
    ) -> Result<Vec<u8>> {
        let mut result = CRYPT_INTEGER_BLOB::default();
        call(&CRYPT_INTEGER_BLOB { cbData: data.len().try_into()?, pbData: data.as_ptr().cast_mut() }, &mut result)?;
        unsafe {
            let copy = slice::from_raw_parts(result.pbData, result.cbData as usize).to_vec();
            LocalFree(Some(HLOCAL(result.pbData.cast())));
            Ok(copy)
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use tauri::async_runtime::block_on;
    use uuid::Uuid;

    use super::*;

    /// A new folder for settings.
    fn folder() -> PathBuf {
        let folder = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir_all(folder.join("local")).unwrap();
        folder
    }

    /// On Windows and macOS with the real protection of the system.
    #[test]
    fn keys_are_only_made_for_a_new_database() {
        let folder = folder();
        let file = folder.join("local/secrets.bin");
        let load = || block_on(load_or_create(&folder)).map(|secrets| serde_json::to_string(&secrets).unwrap());

        let secrets = load().unwrap();
        let data = fs::read(&file).unwrap();
        assert!(!data.windows(10).any(|part| part == b"authSecret"));
        #[cfg(unix)]
        assert_eq!(std::os::unix::fs::PermissionsExt::mode(&file.metadata().unwrap().permissions()) & 0o777, 0o600);
        fs::write(folder.join("local/pika-chat.db"), "").unwrap();
        assert_eq!(load().unwrap(), secrets);

        let damaged = &data[..data.len() - 1];
        fs::write(&file, damaged).unwrap();
        assert!(load().is_err());
        assert_eq!(fs::read(&file).unwrap(), damaged);

        fs::remove_file(&file).unwrap();
        assert!(load().is_err());
        assert!(!file.exists());
        fs::remove_dir_all(folder).unwrap();
    }

    /// Written by the real 1.3.0, once without a keyring and once with one.
    #[cfg(target_os = "linux")]
    #[test]
    fn files_of_the_electron_version_can_be_read() {
        use base64::prelude::BASE64_STANDARD;

        for (version, password, file, admin_password) in [
            (
                b"v10",
                "peanuts",
                "djEwPonXUXSHMH0vR7YRtoqsn2eTzFHQgPa689kZOfvA9i/6N1MryjqXXU7YqP0pg2doURhUDkHWF2YJojksblRdLRwka629mah5\
                 ZavAYJs0cdP3BjGeXrBjbADRrVDzbgeBszaFknU+YAkImmjH2uBfGAfnLGkooPk7iaURCOJzsfQgKujfH6a0DMplG/Ahh409mnhV\
                 c/PtiVHahlZtGZ1vVuT78sw+7A3TzTvY3XIigc1mLPmGv2GWEGzc/0StZVNg",
                "RMZ69Oio9KtMJ57cP61fbTgmFkFiBqBQ",
            ),
            (
                b"v11",
                "lTDhl4ROvwHWSGr2mwmU/A==",
                "djExH07Xcr7XvnaReykjwW748oEzAdOrso4G7pj3xxbB5uDeOOPMs5rS2eic+Hj6DJd463zZHhw6BkhFEV/z8AT/B1ufYwmWhU23\
                 nHj3GdVMAy7c93Bvb70xD3wIj+wyT821bXnxSqBwtBH0TN+cyeTt1PwbHa4vOSFFqodSDng3Ake0d15XYSF3DQqEd8PES/Xnl/k4\
                 D5wxSTuKYoia2c4dxsRVUGw4wyFv5P8cakbvddP2h5bx3sboA5qeyL5SiSxX",
                "1iZ6x_JltjEIPZWXr_F_zH5c1y_eI7CA",
            ),
        ] {
            let file = BASE64_STANDARD.decode(file).unwrap();
            let text = system::open(file.strip_prefix(version).unwrap(), password.as_bytes()).unwrap();
            assert_eq!(serde_json::from_slice::<Secrets>(&text).unwrap().admin_password, admin_password);
        }
    }

    /// Made with the cryptography of Node, as described in research/linux-macos-upgrade.md of the task.
    #[cfg(target_os = "macos")]
    #[test]
    fn files_of_the_electron_version_can_be_read() {
        use base64::prelude::BASE64_STANDARD;

        let text = BASE64_STANDARD.decode("h/3u8moR/gRRbxH1gJWlqg==").unwrap();
        assert_eq!(system::open(&text, b"lTDhl4ROvwHWSGr2mwmU/A==").unwrap(), br#"{"a":1}"#);
    }

    #[cfg(windows)]
    #[test]
    fn files_of_the_electron_version_can_be_read() {
        use aes_gcm::{Aes256Gcm, KeyInit, aead::Aead};
        use base64::prelude::BASE64_STANDARD;
        use serde_json::json;

        let (folder, key, nonce) = (folder(), [7; 32], [1; 12]);
        let key_of_windows = [b"DPAPI", system::protect(&key).unwrap().as_slice()].concat();
        let state = json!({ "os_crypt": { "encrypted_key": BASE64_STANDARD.encode(key_of_windows) } });
        fs::write(folder.join("Local State"), state.to_string()).unwrap();
        let text = json!({ "authSecret": "a", "encryptionSecret": "b", "adminPassword": "c" }).to_string();
        let text = Aes256Gcm::new(&key.into()).encrypt(&nonce.into(), text.as_bytes()).unwrap();
        fs::write(folder.join("local/secrets.bin"), [b"v10", nonce.as_slice(), &text].concat()).unwrap();
        assert_eq!(block_on(load_or_create(&folder)).unwrap().admin_password, "c");

        fs::remove_file(folder.join("Local State")).unwrap();
        assert!(block_on(load_or_create(&folder)).is_err());
        fs::remove_dir_all(folder).unwrap();
    }
}
