import { expect, test } from "bun:test";
import type { Http } from "../src/http.ts";
import { allowedVoice, pickFile, resolveAgentVoices } from "../src/voices.ts";

const WIKI = "https://static.wikia.nocookie.net/valorant/images/c/c7/AstraPick.mp3/revision/latest?cb=20";

test("voice lines: only valorant-api's media host, or an audio file on the wiki's", () => {
  expect(allowedVoice("https://media.valorant-api.com/sounds/x.wav")).toBe("https://media.valorant-api.com/sounds/x.wav");
  expect(allowedVoice(WIKI, "File:AstraPick.mp3")).toBe(WIKI);
  expect(allowedVoice(WIKI)).toBe(WIKI);
  expect(allowedVoice("https://static.wikia.nocookie.net/valorant/images/a/ab/Astra.png/revision/latest", "File:Astra.png")).toBeNull();
  expect(allowedVoice("https://evil.example/AstraPick.mp3", "File:AstraPick.mp3")).toBeNull();
  expect(allowedVoice("http://static.wikia.nocookie.net/x.mp3")).toBeNull();
  expect(allowedVoice(null)).toBeNull();
  expect(pickFile("KAY/O")).toBe("File:KAYOPick.mp3");
});

test("the resolver asks the wiki for each agent's select line and keeps only wiki audio", async () => {
  const asked: string[] = [];
  const http: Http = {
    async request(url) {
      asked.push(url);
      return Response.json({
        query: {
          normalized: [{ from: "File:KAYOPick.mp3", to: "File:KAYOPick.mp3" }],
          pages: {
            "1": { title: "File:AstraPick.mp3", imageinfo: [{ url: WIKI }] },
            "2": { title: "File:KAYOPick.mp3", imageinfo: [{ url: "https://evil.example/KAYOPick.mp3" }] },
            "-1": { title: "File:HushPick.mp3", missing: "" },
          },
        },
      });
    },
  } as Http;
  const voices = await resolveAgentVoices(http, { a: "Astra", k: "KAY/O", h: "Hush" });
  expect(voices).toEqual({ a: WIKI });
  expect(asked).toHaveLength(1);
  expect(decodeURIComponent(asked[0] as string)).toContain("titles=File:AstraPick.mp3|File:KAYOPick.mp3|File:HushPick.mp3");
});

test("the resolver gives null when the wiki can't be reached (the page plays its own sound)", async () => {
  const down: Http = { async request() { return new Response("no", { status: 503 }); } } as Http;
  expect(await resolveAgentVoices(down, { a: "Astra" })).toBeNull();
});
