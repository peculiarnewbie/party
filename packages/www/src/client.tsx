import { render } from "@solidjs/web";
import { RouterProvider } from "@tanstack/solid-router";
import { getRouter } from "./router";
import "@fontsource/bebas-neue/400.css";
import "@fontsource/karla/400.css";
import "@fontsource/karla/500.css";
import "@fontsource/karla/600.css";
import "@fontsource/karla/700.css";
import "./styles/app.css";

const FONT_WAIT_MS = 1200;

function fontsReady(): Promise<unknown> {
    if (typeof document === "undefined" || !document.fonts) {
        return Promise.resolve();
    }
    return Promise.race([
        Promise.all([
            document.fonts.load('400 1em "Bebas Neue"'),
            document.fonts.load("400 1em Karla"),
            document.fonts.load("700 1em Karla"),
        ]),
        new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS)),
    ]).catch(() => undefined);
}

const root = document.getElementById("app");
if (!root) throw new Error("Missing application root");
const router = getRouter();
void fontsReady().then(() => {
    root.replaceChildren();
    render(() => <RouterProvider router={router} />, root);
});
