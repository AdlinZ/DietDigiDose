import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useFocusEffect } from "expo-router";

type LocalAction = {
  route: "inventory" | "community";
  label: string;
  onPress: () => void;
};

const DockAction = createContext<LocalAction | null>(null);
const RegisterAction = createContext<React.Dispatch<React.SetStateAction<LocalAction | null>> | null>(null);

export function DockActionProvider({ children }: { children: ReactNode }) {
  const [action, setAction] = useState<LocalAction | null>(null);
  return (
    <RegisterAction.Provider value={setAction}>
      <DockAction.Provider value={action}>{children}</DockAction.Provider>
    </RegisterAction.Provider>
  );
}

export function useDockAction() {
  return useContext(DockAction);
}

// Tab screens stay mounted. Only the focused screen can lend its action to the dock.
export function useScreenDockAction({ route, label, onPress }: LocalAction) {
  const register = useContext(RegisterAction);
  const handler = useRef(onPress);
  useLayoutEffect(() => { handler.current = onPress; }, [onPress]);

  useFocusEffect(useCallback(() => {
    if (!register) return;
    const action = { route, label, onPress: () => handler.current() };
    register(action);
    return () => register(current => current === action ? null : current);
  }, [register, route, label]));
}
