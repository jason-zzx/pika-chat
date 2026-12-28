import {
  Column,
  FilterChip,
  FlowRow,
  Icon,
  IconButton,
  OutlinedTextField,
  Row,
  Text as ComposeText,
  TextButton,
  useNativeState,
} from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  imePadding,
  padding,
  verticalScroll,
  weight,
} from "@expo/ui/jetpack-compose/modifiers";
import { useEffect, useState } from "react";

import { COMPOSE_ICONS } from "../../components/Icons";
import { useMessages } from "../../i18n";
import { validateFreeformSize } from "../../lib/image-validation";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { BottomSheet } from "./sheet-layout";

type ImageParamsSheetProps = {
  request: MobileImageParamsRequest | null;
  onResolve: (result: MobileImageParamsResult | null) => void;
};

function ChipSection({
  label,
  options,
  selected,
  topPadding,
  labelColor,
  onToggle,
}: {
  label: string;
  options: string[];
  selected: string | undefined;
  topPadding: number;
  labelColor: string;
  onToggle: (option: string) => void;
}) {
  return (
    <Column modifiers={[fillMaxWidth(), padding(0, topPadding, 0, 0)]}>
      <ComposeText
        modifiers={[padding(0, 0, 0, 6)]}
        style={{ typography: "titleSmall" }}
        color={labelColor}
      >
        {label}
      </ComposeText>
      <FlowRow
        horizontalArrangement={{ spacedBy: 8 }}
        verticalArrangement={{ spacedBy: 4 }}
        modifiers={[fillMaxWidth()]}
      >
        {options.map((option) => (
          <FilterChip
            key={option}
            selected={selected === option}
            onClick={() => onToggle(option)}
          >
            <FilterChip.Label>
              <ComposeText>{option}</ComposeText>
            </FilterChip.Label>
          </FilterChip>
        ))}
      </FlowRow>
    </Column>
  );
}

export function ImageParamsSheet({
  request,
  onResolve,
}: ImageParamsSheetProps) {
  const { colors } = usePikaTheme();
  const t = useMessages();

  const [draft, setDraft] = useState<MobileImageParamsResult>({});
  const [dirty, setDirty] = useState(false);
  const [customText, setCustomText] = useState("");
  const customFieldState = useNativeState("");

  useEffect(() => {
    if (!request) return;
    setDraft({ ...request.value });
    setDirty(false);
    const initialCustom =
      request.value.size !== undefined &&
      !request.capability.sizes.includes(request.value.size)
        ? request.value.size
        : "";
    setCustomText(initialCustom);
    customFieldState.value = initialCustom;
  }, [request, customFieldState]);

  if (!request) return null;

  const { capability } = request;
  const n = draft.n ?? 1;
  const trimmedCustom = customText.trim();
  const customInvalid =
    trimmedCustom.length > 0 &&
    !validateFreeformSize(trimmedCustom, capability.freeform);

  function updateDraft(next: MobileImageParamsResult) {
    setDraft(next);
    setDirty(true);
  }

  return (
    <BottomSheet onDismiss={() => onResolve(dirty ? draft : null)}>
      <Column
        modifiers={[
          fillMaxWidth(),
          imePadding(),
          verticalScroll(),
          padding(16, 4, 16, 28),
        ]}
      >
        <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
          <ComposeText
            modifiers={[weight(1)]}
            style={{ typography: "titleMedium" }}
          >
            {request.title}
          </ComposeText>
          <TextButton
            onClick={() => {
              updateDraft({});
              setCustomText("");
              customFieldState.value = "";
            }}
          >
            <ComposeText>{t.common.reset}</ComposeText>
          </TextButton>
        </Row>

        <ChipSection
          label={request.sizeLabel}
          options={capability.sizes}
          selected={draft.size}
          topPadding={12}
          labelColor={colors.onSurfaceVariant}
          onToggle={(option) => {
            updateDraft({
              ...draft,
              size: draft.size === option ? undefined : option,
            });
            setCustomText("");
            customFieldState.value = "";
          }}
        />

        {capability.sizeMode === "freeform" ? (
          <Column modifiers={[fillMaxWidth(), padding(0, 12, 0, 0)]}>
            <ComposeText
              modifiers={[padding(0, 0, 0, 6)]}
              style={{ typography: "titleSmall" }}
              color={colors.onSurfaceVariant}
            >
              {request.customSizeLabel}
            </ComposeText>
            <OutlinedTextField
              value={customFieldState}
              singleLine
              isError={customInvalid}
              onValueChange={(next) => {
                setCustomText(next);
                const trimmed = next.trim();
                if (trimmed.length === 0) {
                  updateDraft({ ...draft, size: undefined });
                } else if (validateFreeformSize(trimmed, capability.freeform)) {
                  updateDraft({ ...draft, size: trimmed });
                }
              }}
              modifiers={[fillMaxWidth()]}
            >
              <OutlinedTextField.Placeholder>
                <ComposeText>{t.sheets.customSizePlaceholder}</ComposeText>
              </OutlinedTextField.Placeholder>
              {customInvalid ? (
                <OutlinedTextField.SupportingText>
                  <ComposeText color={colors.error}>
                    {request.customSizeInvalidLabel}
                  </ComposeText>
                </OutlinedTextField.SupportingText>
              ) : request.sizeRulesHint ? (
                <OutlinedTextField.SupportingText>
                  <ComposeText color={colors.onSurfaceVariant}>
                    {request.sizeRulesHint}
                  </ComposeText>
                </OutlinedTextField.SupportingText>
              ) : null}
            </OutlinedTextField>
          </Column>
        ) : null}

        {capability.qualities && capability.qualities.length > 0 ? (
          <ChipSection
            label={request.qualityLabel}
            options={capability.qualities}
            selected={draft.quality}
            topPadding={14}
            labelColor={colors.onSurfaceVariant}
            onToggle={(option) =>
              updateDraft({
                ...draft,
                quality: draft.quality === option ? undefined : option,
              })
            }
          />
        ) : null}

        {capability.imageSizes && capability.imageSizes.length > 0 ? (
          <ChipSection
            label={request.resolutionLabel}
            options={capability.imageSizes}
            selected={draft.imageSize}
            topPadding={14}
            labelColor={colors.onSurfaceVariant}
            onToggle={(option) =>
              updateDraft({
                ...draft,
                imageSize: draft.imageSize === option ? undefined : option,
              })
            }
          />
        ) : null}

        {capability.nMax > 1 ? (
          <Row
            verticalAlignment="center"
            modifiers={[fillMaxWidth(), padding(0, 16, 0, 0)]}
          >
            <ComposeText
              modifiers={[weight(1)]}
              style={{ typography: "titleSmall" }}
              color={colors.onSurfaceVariant}
            >
              {request.countLabel}
            </ComposeText>
            <IconButton
              enabled={n > 1}
              onClick={() => updateDraft({ ...draft, n: n - 1 })}
            >
              <Icon
                source={COMPOSE_ICONS.remove}
                size={22}
                contentDescription={t.sheets.decreaseCount}
              />
            </IconButton>
            <ComposeText
              modifiers={[padding(12, 0, 12, 0)]}
              style={{ typography: "titleMedium" }}
            >
              {String(n)}
            </ComposeText>
            <IconButton
              enabled={n < capability.nMax}
              onClick={() => updateDraft({ ...draft, n: n + 1 })}
            >
              <Icon
                source={COMPOSE_ICONS.add}
                size={22}
                contentDescription={t.sheets.increaseCount}
              />
            </IconButton>
          </Row>
        ) : null}
      </Column>
    </BottomSheet>
  );
}
