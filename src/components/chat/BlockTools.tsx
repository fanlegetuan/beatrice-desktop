/**
 * [INPUT]:  A block of a reply (a table, a formula, a diagram) and what can be done with it.
 * [OUTPUT]: `BlockTools`: the block with small buttons over its top right corner while the pointer is on it; `blockToolStyle`, `useCopied`.
 * [POS]:    `src/components/chat/`. Upstream: `CopyAsImageBlock.tsx`.
 */
import { View, cleanup, signal, type JSX, type Signal } from "nsh";
import { Button } from "nsh/base";
import { RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon, type IconName } from "../Icon";
import { beatriceTooltip } from "../ui";

const COPIED_MS = 1500;

export interface BlockTool {
  id: string;
  icon: IconName;
  label: string;
  onPress: () => void;
}

/** `copied()` for a moment after `done()`. */
export function useCopied(): { copied: Signal<boolean>; done: () => void } {
  const copied = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));
  return {
    copied,
    done() {
      copied.set(true);
      clearTimeout(timer);
      timer = setTimeout(() => copied.set(false), COPIED_MS);
    },
  };
}

export function BlockTools(props: {
  testID: string;
  tools: readonly BlockTool[];
  /** As wide as its content rather than the text. */
  fitContent?: boolean;
  onWidth?: (width: number) => void;
  children?: JSX.Element;
}): JSX.Element {
  const over = signal(false);
  return (
    <View
      testID={props.testID}
      onMouseEnter={() => over.set(true)}
      onMouseLeave={() => over.set(false)}
      onLayout={({ bounds }) => props.onWidth?.(bounds.size.width)}
      style={{ position: "relative", minWidth: 0, ...(props.fitContent ? { alignSelf: "flex-start", maxWidth: "100%" } : { width: "100%" }) }}
    >
      {props.children}
      <View copyText="" style={{ position: "absolute", top: SPACE["2"], right: SPACE["2"], flexDirection: "row", gap: SPACE["1"] }}>
        <Each of={props.tools} key={(tool) => tool.id}>
          {(tool) => (
            <Button
              testID={`${props.testID}-${tool().id}`}
              accessibilityLabel={tool().label}
              tooltip={beatriceTooltip(tool().label)}
              onPress={() => tool().onPress()}
              hoverStyle={{ backgroundColor: themeColor("cmd-palette-item-hover", activeTheme().tokens.surfaceHover) }}
              focusVisibleStyle={{ opacity: 1 }}
              style={{
                width: SPACE["7"],
                height: SPACE["7"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("msg-code-block-border", activeTheme().tokens.borderDefault),
                backgroundColor: themeColor("msg-code-block-bg", activeTheme().tokens.surfaceCard),
                alignItems: "center",
                justifyContent: "center",
                opacity: over() ? 1 : 0,
              }}
            >
              <Icon name={tool().icon} size={14} color={themeColor("msg-tool-text", activeTheme().tokens.textSecondary)} />
            </Button>
          )}
        </Each>
      </View>
    </View>
  );
}
