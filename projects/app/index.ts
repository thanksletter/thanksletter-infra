import { loadAppConfig } from "./config";

const config = loadAppConfig();

export const env = config.env;
