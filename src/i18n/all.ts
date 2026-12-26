/**
 * [INPUT]:  The languages the app reads when they are wanted.
 * [OUTPUT]: Nothing: whoever imports it has all of them at once.
 * [POS]:    `src/i18n/`, for tests that change the language. The app itself must not import it.
 */
import { addTexts } from "./index";
import { EN_US_TRANSLATIONS } from "./en-US";
import { toTraditional } from "./traditional";
import { ZH_TW_TRANSLATIONS } from "./zh-TW";

addTexts("en-US", EN_US_TRANSLATIONS);
addTexts("zh-TW", ZH_TW_TRANSLATIONS, toTraditional);
