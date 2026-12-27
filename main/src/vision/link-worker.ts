import { readFileSync } from "fs";
import { parentPort } from "worker_threads";
import * as Comlink from "comlink";
import nodeEndpoint from "comlink/dist/umd/node-adapter";
import * as Bindings from "./wasm-bindings";
import { HeistGemFinder } from "./HeistGemFinder";
import { LineReader } from "./runeshape/LineReader";
import { readRewardRows } from "./runeshape/read-panel";
import { ImageData } from "./utils";

let _heistGems: HeistGemFinder;
let _lineReader: LineReader | undefined;
let _changeLangPromise = Promise.resolve();

const WorkerBody = {
  async init(binDir: string) {
    await Bindings.init(binDir);
    _heistGems = await HeistGemFinder.create(binDir);
  },
  async changeLanguage(lang: string, binDir: string) {
    await _changeLangPromise;
    _changeLangPromise = Bindings.changeLanguage(lang, binDir);
    await _changeLangPromise;
  },
  async findHeistGems(screenshot: ImageData) {
    await _changeLangPromise;
    return _heistGems.ocrScreenshot(screenshot);
  },
  async readRunePanel(image: ImageData, modelPath: string) {
    _lineReader ??= new LineReader(readFileSync(modelPath));
    const startTime = performance.now();
    const rows = readRewardRows(_lineReader, image);
    return { elapsed: performance.now() - startTime, rows };
  },
};
Comlink.expose(WorkerBody, nodeEndpoint(parentPort!));

export type WorkerAPI = Comlink.Remote<typeof WorkerBody>;
