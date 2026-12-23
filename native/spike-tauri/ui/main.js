const { invoke } = window.__TAURI__.core;
const showError = (error) => (document.getElementById("error").textContent = String(error));

async function render() {
  const servers = await invoke("list_servers");
  const entries = servers.map((server) => [server.url, () => invoke("connect", { id: server.id })]);
  if (await invoke("has_local")) entries.unshift(["This computer", () => invoke("connect_local")]);
  document.getElementById("list").replaceChildren(
    ...entries.map(([name, open]) => {
      const button = document.createElement("button");
      button.textContent = name;
      button.onclick = () => open().catch(showError);
      const item = document.createElement("li");
      item.append(button);
      return item;
    }),
  );
}

document.getElementById("form").onsubmit = (event) => {
  event.preventDefault();
  invoke("save_server", { url: document.getElementById("url").value }).then(render, showError);
};
void render();
