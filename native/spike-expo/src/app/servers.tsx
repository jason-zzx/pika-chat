import { Button, Column, Host, LazyColumn, ListItem, Text } from "@expo/ui/jetpack-compose";
import { clickable } from "@expo/ui/jetpack-compose/modifiers";
import { useState } from "react";
import { StyleSheet, TextInput, useColorScheme, View } from "react-native";

import { connect, useServers } from "../server";

export default function Servers() {
  const { servers } = useServers();
  const [address, setAddress] = useState("");
  return (
    <View style={styles.screen}>
      <TextInput
        style={[styles.input, { color: useColorScheme() === "dark" ? "#fff" : "#000" }]}
        value={address}
        onChangeText={setAddress}
        placeholder="https://chat.example.com"
        placeholderTextColor="#888"
        autoCapitalize="none"
        keyboardType="url"
      />
      <Host matchContents={{ vertical: true }}>
        <Column horizontalAlignment="end">
          <Button enabled={URL.canParse(address)} onClick={() => connect(new URL(address).origin)}>
            <Text>Connect</Text>
          </Button>
        </Column>
      </Host>
      <Host style={styles.list}>
        <LazyColumn>
          {servers.map((origin) => (
            <ListItem key={origin} modifiers={[clickable(() => connect(origin))]}>
              <ListItem.HeadlineContent>
                <Text>{origin}</Text>
              </ListItem.HeadlineContent>
            </ListItem>
          ))}
        </LazyColumn>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 16, gap: 12 },
  input: { borderWidth: 1, borderColor: "#888", borderRadius: 8, padding: 12, fontSize: 16 },
  list: { flex: 1 },
});
