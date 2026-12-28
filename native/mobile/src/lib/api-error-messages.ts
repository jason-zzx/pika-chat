import { getMessages } from "../i18n";
import { ApiError } from "./api";

export function resolveApiErrorMessage(
  error: unknown,
  fallback: string,
): string {
  if (!(error instanceof ApiError)) {
    return fallback;
  }
  const e = getMessages().errors;
  if (error.status === 429) {
    return e.rateLimited;
  }

  switch (error.messageKey) {
    case "validation.failed":
      return e.validationFailed;
    case "model.notAvailable":
      return e.modelNotAvailable;
    case "assistant.nameTaken":
      return e.assistantNameTaken;
    case "assistant.notFound":
      return e.assistantNotFound;
    case "assistant.lastOne":
      return e.assistantLastOne;
    case "import.invalidFile":
      return e.importInvalidFile;
    case "import.fileUnsupported":
      return e.importFileUnsupported(String(error.params?.filename));
    case "import.fileTooLarge":
      return e.importFileTooLarge(
        String(error.params?.filename),
        String(error.params?.limit),
      );
    case "file.tooLarge":
      return e.fileTooLarge(String(error.params?.limit));
    case "file.unsupportedType":
      return e.fileUnsupportedType;
    case "file.quotaExceeded":
      return e.fileQuotaExceeded;
    case "file.uploadFailed":
      return e.fileUploadFailed;
    case "knowledge.notFound":
      return e.knowledgeNotFound;
    case "knowledge.unsupported":
      return e.knowledgeUnsupported;
    case "knowledge.failed":
      return e.knowledgeFailed;
    case "knowledge.tooLong":
      return e.knowledgeTooLong;
    case "knowledge.empty":
      return e.knowledgeEmpty;
    case "memory.notFound":
      return e.memoryNotFound;
    case "memory.conflict":
      return e.memoryConflict;
    case "memory.duplicate":
      return e.memoryDuplicate;
    case "memory.full":
      return e.memoryFull;
    case "share.notFound":
      return e.shareNotFound;
  }

  switch (error.code) {
    case "INVALID_PASSWORD":
      return e.invalidPassword;
    case "PASSWORD_TOO_SHORT":
      return e.passwordTooShort;
    case "PASSWORD_TOO_LONG":
      return e.passwordTooLong;
    case "INVALID_CODE":
      return e.invalidCode;
    case "TOTP_ALREADY_ENABLED":
      return e.totpAlreadyEnabled;
  }

  return fallback;
}
