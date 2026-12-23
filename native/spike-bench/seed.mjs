// Sets up an empty test server: admin account, mock provider, bench conversation. Prints JSON.
// Usage: node seed.mjs <serverUrl> <mockUrl>
import { conversation } from "./fixture.mjs";

const [server, mock] = process.argv.slice(2);
let cookie = "";
const call = async (method, path, body) => {
  const form = body instanceof FormData;
  const res = await fetch(server + path, {
    method,
    headers: { origin: server, cookie, ...(form || !body ? {} : { "content-type": "application/json" }) },
    body: form ? body : body && JSON.stringify(body),
  });
  const set = res.headers.getSetCookie().map((value) => value.split(";")[0]);
  if (set.length) cookie = set.join("; ");
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
};

const account = { username: "bench", email: "bench@example.com", password: "bench-password" };
await call("POST", "/api/setup", account);
const provider = await call("POST", "/api/providers", { name: "Mock", baseUrl: `${mock}/v1`, apiKey: "mock-key" });
for (const modelId of ["mock-ok", "mock-error", "mock-long"]) await call("POST", `/api/providers/${provider.id}/models`, { modelId });
const assistants = await call("GET", "/api/assistants");
const assistant = (assistants.assistants ?? assistants)[0];
await call("PATCH", `/api/assistants/${assistant.id}`, { defaultProviderConfigId: provider.id, defaultModelId: "mock-ok" });
const form = new FormData();
form.set("conversation", JSON.stringify(conversation));
const { topic } = await call("POST", `/api/assistants/${assistant.id}/topics/import`, form);
console.log(JSON.stringify({ server, cookie, providerId: provider.id, assistantId: assistant.id, topicId: topic.id, path: `/assistant/${assistant.id}/${topic.id}` }));
