import { Column, Host, Icon, LazyColumn, ListItem, ModalBottomSheet, Text } from "@expo/ui/jetpack-compose";
import { clickable, padding } from "@expo/ui/jetpack-compose/modifiers";

import type { AvailableModel } from "@/lib/schemas/provider";
import type { ComposerModelPick } from "@/stores/composer-store";
import { groupAvailableModels, modelGroupHeading, sameModelPick } from "../../../src/components/chat/model-pick";

export type SheetSection = {
  title?: string;
  rows: { key: string; label: string; selected: boolean; onPick: () => void }[];
};

export function PickSheet({ sections, onClose }: { sections: SheetSection[]; onClose: () => void }) {
  return (
    <Host matchContents>
      <ModalBottomSheet onDismissRequest={onClose}>
        <LazyColumn contentPadding={{ bottom: 24 }}>
          {sections.map((section, index) => (
            <Column key={section.title ?? index}>
              {section.title ? (
                <Text modifiers={[padding(16, 12, 16, 4)]} style={{ typography: "labelLarge" }}>
                  {section.title}
                </Text>
              ) : null}
              {section.rows.map((row) => (
                <ListItem key={row.key} modifiers={[clickable(row.onPick)]}>
                  <ListItem.HeadlineContent>
                    <Text>{row.label}</Text>
                  </ListItem.HeadlineContent>
                  {row.selected ? (
                    <ListItem.TrailingContent>
                      <Icon source={require("../assets/icons/check.xml")} contentDescription="Selected" />
                    </ListItem.TrailingContent>
                  ) : null}
                </ListItem>
              ))}
            </Column>
          ))}
        </LazyColumn>
      </ModalBottomSheet>
    </Host>
  );
}

export function modelSections(
  models: AvailableModel[],
  value: ComposerModelPick | null,
  onPick: (pick: ComposerModelPick) => void,
): SheetSection[] {
  return groupAvailableModels(models).map((group) => ({
    title: modelGroupHeading(group).configName,
    rows: group.models.map(({ configId, modelId }) => ({
      key: `${configId}::${modelId}`,
      label: modelId,
      selected: sameModelPick(value, { configId, modelId }),
      onPick: () => onPick({ configId, modelId }),
    })),
  }));
}
