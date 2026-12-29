import { Noto_Sans_TC, Space_Mono } from "next/font/google";

// preload: false everywhere, so pages of events without this theme never fetch these fonts.
// Font files are only downloaded when an element on the page actually uses the family.

/** English titles, numbers and technical labels */
const spaceMono = Space_Mono({ weight: ["400", "700"], subsets: ["latin"], display: "swap", preload: false });

/** Body text. Google serves CJK in unicode-range slices, so only the slices a page uses are downloaded. */
const notoSansTC = Noto_Sans_TC({ subsets: ["latin"], display: "swap", preload: false });

/**
 * next/font generates hashed family names, so theme.css can't name these fonts directly. They reach it through these
 * custom properties (see themes/fonts.ts and EventTheme).
 */
export const sitcon2027FontVars = {
	"--sitcon27-font-mono": spaceMono.style.fontFamily,
	"--sitcon27-font-sans": notoSansTC.style.fontFamily
};
