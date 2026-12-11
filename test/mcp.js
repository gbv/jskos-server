// Tests for the MCP endpoint

import chai from "./chai.js"
import { app } from "../server.js"
import assert from "node:assert"
import fs from "node:fs"
import { assertMongoDB, dropDatabaseBeforeAndAfter, setupInMemoryMongo, createCollectionsAndIndexes, teardownInMemoryMongo } from "./test-utils.js"
import { summarizeScheme } from "../utils/summarize.js"

const schemes = JSON.parse(fs.readFileSync("./test/terminologies/terminologies.json"))

/**
 * Sends a JSON-RPC request to the MCP endpoint and returns the JSON-RPC response.
 */
async function rpc(method, params = {}) {
  const res = await chai.request.execute(app)
    .post("/mcp")
    .set("Content-Type", "application/json")
    .set("Accept", "application/json, text/event-stream")
    .send({ jsonrpc: "2.0", id: 1, method, params })
  res.should.have.status(200)
  const isEventStream = res.headers["content-type"].startsWith("text/event-stream")
  const json = isEventStream ? res.text.split("\n").find(line => line.startsWith("data: ")).slice(6) : res.text
  return JSON.parse(json)
}

async function callTool(name, args) {
  const { result } = await rpc("tools/call", { name, arguments: args })
  return result.isError ? result : JSON.parse(result.content[0].text)
}

describe("MCP endpoint", () => {
  before(async () => {
    const mongoUri = await setupInMemoryMongo({ replSet: false })
    process.env.MONGO_URI = mongoUri
  })

  after(async () => {
    await teardownInMemoryMongo()
  })

  dropDatabaseBeforeAndAfter()

  // text indexes are needed by search_vocabularies and must be created after dropping the database
  before(async () => {
    await createCollectionsAndIndexes()
    const res = await chai.request.execute(app).post("/voc").send(schemes)
    res.should.have.status(201)
  })

  assertMongoDB()

  it("should introduce the service in its instructions", async () => {
    const { result } = await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "0" },
    })
    assert.equal(result.serverInfo.title, "Testing")
    assert.match(result.instructions, /^Testing is a registry of knowledge organization systems/)
  })

  it("should list tools with parameters from the OpenAPI Description", async () => {
    const { result } = await rpc("tools/list")
    const tools = Object.fromEntries(result.tools.map(tool => [tool.name, tool]))
    assert.deepEqual(Object.keys(tools).sort(), ["list_vocabularies", "search_vocabularies"])
    assert.deepEqual(tools.search_vocabularies.inputSchema.required, ["search"])
    assert.equal(tools.list_vocabularies.inputSchema.properties.limit.default, 10)
    assert.match(tools.search_vocabularies.description, /registered in Testing/)
    assert.ok(tools.list_vocabularies.inputSchema.properties.sort.enum.includes("label"))
    assert.equal(tools.list_vocabularies.annotations.readOnlyHint, true)
  })

  it("should search vocabularies and return summaries", async () => {
    const result = await callTool("search_vocabularies", { search: "Wirtschaft" })
    assert.equal(result.total, 1)
    assert.equal(result.items[0].uri, "http://bartoc.org/en/node/313")
    assert.deepEqual(result.items[0], summarizeScheme(schemes.find(scheme => scheme.uri === result.items[0].uri)))
  })

  it("should list vocabularies with pagination", async () => {
    const result = await callTool("list_vocabularies", { limit: 1 })
    assert.equal(result.total, schemes.length)
    assert.equal(result.count, 1)
    assert.equal(result.offset, 0)
  })

  it("should return full records when asked for a URI", async () => {
    const uri = "http://bartoc.org/en/node/313"
    const result = await callTool("list_vocabularies", { uri })
    assert.equal(result.items.length, 1)
    assert.deepEqual(result.items[0].license, schemes.find(scheme => scheme.uri === uri).license)
    assert.ok(Object.keys(result.items[0]).every(key => !key.startsWith("_")))
  })

  it("should reject invalid arguments", async () => {
    const result = await callTool("list_vocabularies", { sort: "unknown" })
    assert.equal(result.isError, true)
  })
})

describe("summarizeScheme", () => {
  const scheme = {
    uri: "http://bartoc.org/en/node/528",
    notation: ["NLM"],
    prefLabel: { en: "National Library of Medicine Classification" },
    type: ["http://www.w3.org/2004/02/skos/core#ConceptScheme", "http://w3id.org/nkos/nkostype#classification_schema"],
    publisher: [{ uri: "http://viaf.org/viaf/139054940", prefLabel: { fr: "NLM (fr)", en: "National Library of Medicine" } }],
    license: [{ uri: "http://creativecommons.org/publicdomain/zero/1.0/" }],
    subject: [{ uri: "http://dewey.info/class/610/e23/", notation: ["610"], inScheme: [{ uri: "http://bartoc.org/en/node/241" }] }],
    definition: { en: ["x".repeat(500)] },
    ADDRESS: { locality: "Bethesda" },
    partOf: [],
  }

  it("should keep identifying fields and drop administrative data", () => {
    const summary = summarizeScheme(scheme)
    assert.deepEqual(Object.keys(summary), ["uri", "notation", "prefLabel", "type", "publisher", "license", "subject", "definition"])
    assert.deepEqual(summary.type, ["http://w3id.org/nkos/nkostype#classification_schema"])
    assert.deepEqual(summary.publisher, [{ uri: "http://viaf.org/viaf/139054940", label: "National Library of Medicine" }])
    assert.deepEqual(summary.license, ["http://creativecommons.org/publicdomain/zero/1.0/"])
    assert.deepEqual(summary.subject, [{ uri: "http://dewey.info/class/610/e23/", notation: ["610"] }])
  })

  it("should shorten definitions and prefer German", () => {
    assert.equal(summarizeScheme(scheme).definition.length, 300)
    assert.equal(summarizeScheme({ uri: "x", definition: { en: ["English"], de: ["Deutsch"] } }).definition, "Deutsch")
  })
})
