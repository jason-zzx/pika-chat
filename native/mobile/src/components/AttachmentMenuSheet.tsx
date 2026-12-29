import { Column, Icon, ListItem, Text } from "@expo/ui/jetpack-compose";
import {
  clickable,
  padding,
  verticalScroll,
} from "@expo/ui/jetpack-compose/modifiers";
import type { ImageSourcePropType } from "react-native";

import type {
  AttachmentMode,
  FileChooserRequestEvent,
} from "../../modules/pika-webview";
import { BottomSheet } from "../features/sheets/sheet-layout";
import { useMessages } from "../i18n";
import { usePikaTheme } from "../theme/PikaThemeProvider";

const MODE_ICONS: Record<AttachmentMode, ImageSourcePropType> = {
  camera: require("../../assets/icons/camera.xml"),
  photo: require("../../assets/icons/photo.xml"),
  file: require("../../assets/icons/file.xml"),
};

type AttachmentMenuSheetProps = {
  request: FileChooserRequestEvent | null;
  onSelect: (requestId: number, mode: AttachmentMode) => void;
  onCancel: (requestId: number) => void;
};

export function AttachmentMenuSheet({
  request,
  onSelect,
  onCancel,
}: AttachmentMenuSheetProps) {
  const { colors } = usePikaTheme();
  const t = useMessages().attachment;
  if (!request) return null;

  return (
    <BottomSheet onDismiss={() => onCancel(request.requestId)}>
      <Column modifiers={[verticalScroll(), padding(0, 0, 0, 24)]}>
        <Text
          modifiers={[padding(20, 4, 20, 8)]}
          style={{ typography: "titleMedium" }}
        >
          {t.title}
        </Text>
        {request.modes.map((mode) => (
          <ListItem
            key={mode}
            colors={{ containerColor: colors.sheetBg }}
            modifiers={[clickable(() => onSelect(request.requestId, mode))]}
          >
            <ListItem.LeadingContent>
              <Icon
                source={MODE_ICONS[mode]}
                size={24}
                contentDescription={t[mode]}
              />
            </ListItem.LeadingContent>
            <ListItem.HeadlineContent>
              <Text>{t[mode]}</Text>
            </ListItem.HeadlineContent>
          </ListItem>
        ))}
      </Column>
    </BottomSheet>
  );
}
