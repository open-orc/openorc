import { createContext, useContext } from "react";

const Split = createContext(false);

export const SplitProvider = Split.Provider;

/** Whether the window shows the list beside what it opens, as an iPad does, or one over the other, as a phone does. */
export const useSplit = (): boolean => useContext(Split);
