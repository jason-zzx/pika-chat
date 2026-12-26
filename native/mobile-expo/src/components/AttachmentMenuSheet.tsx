import {
  Column,
  Host,
  Icon,
  ListItem,
  ModalBottomSheet,
  Text,
} from "@expo/ui/jetpack-compose";
import { clickable, padding } from "@expo/ui/jetpack-compose/modifiers";
import type { ImageSourcePropType } from "react-native";

import type {
  AttachmentMode,
  FileChooserRequestEvent,
} from "../../modules/pika-webview";
import { getMessages } from "../i18n";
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
  const theme = usePikaTheme();
  const t = getMessages().attachment;

  if (!request) return null;

  const labels: Record<AttachmentMode, string> = {
    camera: t.camera,
    photo: t.photo,
    file: t.file,
  };

  return (
    <Host
      matchContents
      colorScheme={theme.resolvedScheme}
      colorOverrides={theme.colorOverrides}
    >
      <ModalBottomSheet onDismissRequest={() => onCancel(request.requestId)}>
        <Column modifiers={[padding(0, 0, 0, 24)]}>
          <Text
            modifiers={[padding(20, 4, 20, 8)]}
            style={{ typography: "titleMedium" }}
          >
            {t.title}
          </Text>
          {request.modes.map((mode) => (
            <ListItem
              key={mode}
              modifiers={[clickable(() => onSelect(request.requestId, mode))]}
            >
              <ListItem.LeadingContent>
                <Icon
                  source={MODE_ICONS[mode]}
                  size={24}
                  contentDescription={labels[mode]}
                />
              </ListItem.LeadingContent>
              <ListItem.HeadlineContent>
                <Text>{labels[mode]}</Text>
              </ListItem.HeadlineContent>
            </ListItem>
          ))}
        </Column>
      </ModalBottomSheet>
    </Host>
  );
}
