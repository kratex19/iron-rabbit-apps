// Jest's jsdom environment does not provide the Web TextEncoder APIs
// used by browser storage services. Node supplies compatible implementations.
import { TextEncoder, TextDecoder } from "util";

global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;
