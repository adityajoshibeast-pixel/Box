import { createContext, useContext } from "react";

export const AccountContext = createContext({
  user: null, // { name, email, method } once signed in
  ready: false, // true once we know whether someone is signed in
  // Shows the sign-in window. `onSuccess` runs once the visitor is in.
  openLogin: () => {},
  signOut: () => {},
});

export function useAccount() {
  return useContext(AccountContext);
}
