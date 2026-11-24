import { envName } from "@thanksletter/components";
import { loadAppConfig } from "./config";

const config = loadAppConfig();

export const env = config.env;
export const namePrefix = envName(config.env, "");
export const sharedStack = config.sharedStack;
