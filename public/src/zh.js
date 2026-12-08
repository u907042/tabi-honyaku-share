// 即時翻譯的中文字幕是簡體（gpt-realtime-translate 只收 zh），精修出來前先逐字轉成台灣繁體顯示。
// 只帶字元表與台灣用語表，不帶 1 MB 的簡繁詞組表；少數一簡對多繁的字可能轉錯，精修版會整段取代。
import { ConverterFactory } from "../vendor/opencc/core.js";
import STCharacters from "../vendor/opencc/dict/STCharacters.js";
import TWPhrases from "../vendor/opencc/dict/TWPhrases.js";
import TWVariantsPhrases from "../vendor/opencc/dict/TWVariantsPhrases.js";
import TWVariants from "../vendor/opencc/dict/TWVariants.js";

const convert = ConverterFactory([STCharacters], [TWPhrases], [TWVariantsPhrases, TWVariants]);

/** @param {string} s */
export const toTaiwan = (s) => (s ? convert(s) : s);
