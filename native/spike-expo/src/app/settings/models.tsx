import { Host, LazyColumn, ListItem, Text } from "@expo/ui/jetpack-compose";
import { clickable, fillMaxSize } from "@expo/ui/jetpack-compose/modifiers";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ToastAndroid, View } from "react-native";

import type { ModelPreferencePurpose, ModelPreferences } from "@/lib/schemas/model-preferences";
import type { AvailableModel } from "@/lib/schemas/provider";
import type { ComposerModelPick } from "@/stores/composer-store";
import { pairFromIds } from "../../../../../src/components/chat/model-pick";
import { modelSections, PickSheet } from "../../PickSheet";
import { api } from "../../server";

const PATH = "/api/account/model-preferences";
const ROWS: { purpose: ModelPreferencePurpose; title: string }[] = [
  { purpose: "chat", title: "Default chat model" },
  { purpose: "title", title: "Title generation model" },
  { purpose: "compression", title: "Context compression model" },
  { purpose: "translation", title: "Translation model" },
];

export default function Models() {
  const [preferences, setPreferences] = useState<ModelPreferences | null>(null);
  const [models, setModels] = useState<AvailableModel[]>([]);
  const [purpose, setPurpose] = useState<ModelPreferencePurpose | null>(null);

  useFocusEffect(
    useCallback(() => {
      void api<ModelPreferences>(PATH).then(setPreferences);
      void api<AvailableModel[]>("/api/models").then(setModels);
    }, []),
  );

  function save(slot: ModelPreferencePurpose, pick: ComposerModelPick | null) {
    setPurpose(null);
    const pair = pick && { providerConfigId: pick.configId, modelId: pick.modelId };
    api<ModelPreferences>(PATH, { method: "PATCH", body: { ...preferences, [slot]: pair } })
      .then(setPreferences)
      .catch((error: Error) => ToastAndroid.show(error.message, ToastAndroid.LONG));
  }

  const chosen = purpose && preferences?.[purpose];
  return (
    <View style={{ flex: 1 }}>
      <Host style={{ flex: 1 }}>
        <LazyColumn modifiers={[fillMaxSize()]}>
          {preferences
            ? ROWS.map((row) => (
                <ListItem key={row.purpose} modifiers={[clickable(() => setPurpose(row.purpose))]}>
                  <ListItem.HeadlineContent>
                    <Text>{row.title}</Text>
                  </ListItem.HeadlineContent>
                  <ListItem.SupportingContent>
                    <Text>{preferences[row.purpose]?.modelId ?? "Not set"}</Text>
                  </ListItem.SupportingContent>
                </ListItem>
              ))
            : null}
        </LazyColumn>
      </Host>
      {purpose ? (
        <PickSheet
          onClose={() => setPurpose(null)}
          sections={[
            { rows: [{ key: "none", label: "No default model", selected: !chosen, onPick: () => save(purpose, null) }] },
            ...modelSections(models, pairFromIds(chosen?.providerConfigId, chosen?.modelId), (pick) => save(purpose, pick)),
          ]}
        />
      ) : null}
    </View>
  );
}
