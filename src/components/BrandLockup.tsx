import { Image, View } from "nsh";

import accountAvatar from "../../assets/brand/cindy-avatar-account.png";
import headImageLight from "../../assets/brand/head-image-light.png";
import logoDark from "../../assets/brand/logo-dark.webp";
import logoLight from "../../assets/brand/logo-light.webp";
import { activeTheme } from "../theme/themeStore";

export const BRAND_ASSETS = {
  accountAvatar,
  headDark: headImageLight,
  headLight: headImageLight,
  logoDark,
  logoLight,
};

/** Beatrice horizontal brand lockup (circular head mark + wordmark), mirroring ThemeBrandLockup. */
export function BrandLockup(props: { size?: "default" | "sm"; testID?: string }) {
  const dark = () => activeTheme().type === "dark";
  const iconSize = () => (props.size === "sm" ? 36 : 50);
  const logoWidth = () => (props.size === "sm" ? 114 : 157);
  const logoHeight = () => (props.size === "sm" ? 28 : 38);

  return (
    <View
      testID={props.testID}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: props.size === "sm" ? 8 : 9,
      }}
    >
      <View
        style={{
          width: iconSize(),
          height: iconSize(),
          flexShrink: 0,
          borderRadius: iconSize() / 2,
          overflow: "hidden",
        }}
      >
        <Image
          src={headImageLight}
          style={{ width: iconSize(), height: iconSize(), objectFit: "cover" }}
        />
      </View>
      <View
        style={{
          width: logoWidth(),
          height: logoHeight(),
          flexShrink: 0,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Image
          src={dark() ? logoDark : logoLight}
          style={{
            width: logoWidth(),
            height: logoHeight(),
            objectFit: "contain",
          }}
        />
      </View>
    </View>
  );
}
