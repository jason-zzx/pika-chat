import { redirect } from "next/navigation";

export default function SettingsMcpPage() {
  redirect("/settings/extensions?tab=mcp");
}
