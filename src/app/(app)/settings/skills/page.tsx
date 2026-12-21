import { redirect } from "next/navigation";

export default function SettingsSkillsPage() {
  redirect("/settings/extensions?tab=skills");
}
