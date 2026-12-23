import { Host, HorizontalDivider, LazyColumn, ListItem, Text } from "@expo/ui/jetpack-compose";
import { clickable, fillMaxSize } from "@expo/ui/jetpack-compose/modifiers";
import { router } from "expo-router";

import { signOut } from "../../server";

const web = (path: string, title: string) => ({
  title,
  open: () => router.push({ pathname: "/web", params: { path } }),
});

const ROWS = [
  web("/settings/general", "General"),
  { title: "Models", open: () => router.push("/settings/models") },
  web("/settings/providers", "Providers"),
  web("/settings/search", "Web search"),
  web("/settings/extensions", "Extensions"),
  web("/settings/files", "Files"),
  web("/settings/shares", "Shares"),
  web("/settings/account", "Account"),
  web("/settings/about", "About"),
];

const SHELL_ROWS = [
  { title: "Servers", open: () => router.push("/servers") },
  { title: "Sign out", open: () => void signOut() },
];

export default function Settings() {
  return (
    <Host style={{ flex: 1 }}>
      <LazyColumn modifiers={[fillMaxSize()]}>
        {ROWS.map(row)}
        <HorizontalDivider />
        {SHELL_ROWS.map(row)}
      </LazyColumn>
    </Host>
  );
}

function row({ title, open }: { title: string; open: () => void }) {
  return (
    <ListItem key={title} modifiers={[clickable(open)]}>
      <ListItem.HeadlineContent>
        <Text>{title}</Text>
      </ListItem.HeadlineContent>
    </ListItem>
  );
}
