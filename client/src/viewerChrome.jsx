import { createContext, useContext } from "react";

// Lets a page tell the app shell to hide floating chrome (right now, the
// "Get update alerts" card) that would otherwise crowd a tight viewing area
// - the PDF viewer in particular. Everything else about that card is
// unchanged; this only controls whether it's mounted at all.
export const ViewerChromeContext = createContext({
  setHideSignup: () => {},
});

export function useViewerChrome() {
  return useContext(ViewerChromeContext);
}
