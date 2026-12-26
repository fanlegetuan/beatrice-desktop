/**
 * INPUT:  `value` (the digits, "" for none), `onChange`, `placeholder`, `label` for screen readers, `style`.
 * OUTPUT: `DigitsInput`, a text field that takes nothing but digits; `digitsField`, the same for a field with a look of its own;
 *         `digitsOf`, the digits of a text.
 * POS:    Shared UI (`src/components/ui`). For whole numbers the user types, as upstream's `<input type="number">`.
 *
 * Dropping the other characters in `onChange` is not enough: the native field is written only when `value`
 * differs from what was last bound. A letter typed into "12" leaves "12", nothing is written, and the letter
 * stays on the screen. So the field's own text is bound first and the digits right after it.
 */
import { cleanup, linkedSignal, type JSX } from "nsh";
import { Input, type InputProps } from "nsh/base";

/** The digits of `text`. Full-width ones (`１２`, as Chinese input methods type them) count too. */
export function digitsOf(text: string): string {
  return text.replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0)).replace(/[^0-9]/g, "");
}

/** What such a field shows, and what it does with what is typed. To be called once by the component that has it. */
export function digitsField(value: () => string, onChange: (digits: string) => void): { shown: () => string; onType: (text: string) => void } {
  const shown = linkedSignal(value);
  let putBack: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(putBack));
  return {
    shown,
    onType: (text) => {
      clearTimeout(putBack);
      const digits = digitsOf(text);
      if (digits !== text && digits === shown()) {
        shown.set(text);
        putBack = setTimeout(() => shown.set(digits), 0);
      } else {
        shown.set(digits);
      }
      if (digits !== value()) onChange(digits);
    },
  };
}

export function DigitsInput(props: {
  testID?: string;
  label?: string;
  value: string;
  placeholder?: string;
  onChange: (digits: string) => void;
  style?: InputProps["style"];
}): JSX.Element {
  const field = digitsField(() => props.value, (digits) => props.onChange(digits));
  return (
    <Input
      autoCorrect={false}
      keyboardType="number-pad"
      testID={props.testID}
      accessibilityLabel={props.label}
      value={field.shown()}
      placeholder={props.placeholder}
      onChange={({ value }) => field.onType(value)}
      style={props.style}
    />
  );
}
