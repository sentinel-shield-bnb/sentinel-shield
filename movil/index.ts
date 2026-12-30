// The order matters: what the keys need has to be there before they are loaded.
import "./src/arranque";
import { registerRootComponent } from "expo";
import App from "./App";

registerRootComponent(App);
