// Imported before everything else by the process that reads a file, so that no module of a reader runs earlier.
import { closeOff } from "./closed-off";

closeOff();
