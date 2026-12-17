import { isShellEnvironment } from "./shell-detect";

export function serviceDefault(name: "ebb" | "draw" | "heartbeat") {
    if (!isShellEnvironment()) return "/" + name;
    const services = (window as Window & {
        __FLOAT_SERVICES__?: Partial<Record<"ebb" | "draw" | "heartbeat", string>>;
    }).__FLOAT_SERVICES__;
    return services?.[name] ?? "http://47.242.170.178/" + name;
}
