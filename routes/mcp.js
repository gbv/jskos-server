import { McpServer, createMcpHandler, fromJsonSchema } from "@modelcontextprotocol/server"
import { toNodeHandler } from "@modelcontextprotocol/node"
import { createServices } from "../services/index.js"
import { cleanJSON } from "./utils.js"
import { summarizeScheme } from "../utils/summarize.js"
import info from "../package.json" with { type: "json" }

/**
 * Number of results a tool returns when no `limit` is given. It is lower than the API
 * default of 100 to keep tool results small for the language model.
 *
 * @const {number}
 */
const defaultLimit = 10

/**
 * Examples of knowledge organization systems, used in the tool descriptions and server
 * instructions so the language model recognizes what counts as a vocabulary.
 *
 * @const {string}
 */
const kosExamples = "classifications (e.g. DDC, RVK, BK), thesauri (e.g. STW), subject heading systems, "
  + "authority files (e.g. GND) and other controlled vocabularies"

/**
 * Definitions of the tools offered by the MCP endpoint, each wrapping one read-only
 * GET operation of the API. `description` maps the service name to the MCP tool
 * description, which the language model reads to decide whether to call the tool.
 *
 * @const {Array<Object>}
 */
const toolDefinitions = [
  {
    name: "search_vocabularies",
    operationId: "getVocSearch",
    title: "Search vocabularies",
    description: serviceName => `Search the knowledge organization systems registered in ${serviceName}: ${kosExamples}. `
      + `Use it to find vocabularies in ${serviceName} about a topic or by name, abbreviation or notation. `
      + "Matches labels, notations, publishers and other descriptive text. Use short keywords and try German and English terms, "
      + "because labels are often only available in one of these languages. "
      + "Returns compact summaries of concept schemes with shortened definitions.",
    parameters: ["search", "limit", "offset"],
    required: ["search"],
    query: (services, query) => services.scheme.search(query),
    summarize: summarizeScheme,
  },
  {
    name: "list_vocabularies",
    operationId: "getVoc",
    title: "List vocabularies",
    description: serviceName => `List the knowledge organization systems registered in ${serviceName}: ${kosExamples}. `
      + `Use it for overviews such as which vocabularies ${serviceName} contains, and to filter by language, type, subject, publisher or license. `
      + "Filters expect URIs, except `notation` and `languages`. "
      + "Use search_vocabularies instead to find vocabularies by keyword. "
      + "Returns compact summaries of concept schemes with shortened definitions. "
      + "Pass `uri` to get the full JSKOS records of specific vocabularies, e.g. for contact details or the complete definition.",
    parameters: ["uri", "notation", "languages", "type", "subject", "publisher", "license", "partOf", "sort", "order", "limit", "offset"],
    query: (services, query) => services.scheme.queryItems(query),
    summarize: summarizeScheme,
    fullRecordParameter: "uri",
  },
]

/**
 * Returns the instructions of the MCP server, which tell models when to use its tools.
 *
 * @param {string} serviceName name of the service
 * @returns {string} server instructions
 */
export function buildInstructions(serviceName) {
  return `${serviceName} is a registry of knowledge organization systems (KOS): ${kosExamples}, described in JSKOS format. `
    + "Use its tools whenever the user asks which vocabularies, classifications, thesauri or authority files exist or are available, "
    + "which ones cover a topic or language, or asks for details such as publisher, license, languages, URI or notation of one. "
    + "Prefer the tools over general knowledge for these questions. "
    + `Results only cover vocabularies registered in ${serviceName}, so name it as the source when reporting them.`
}

/**
 * Finds an operation of an OpenAPI Description by its operationId.
 *
 * @param {Object} spec OpenAPI Description
 * @param {string} operationId operationId to look for
 * @returns {Object|undefined} OpenAPI Operation Object, or undefined if the endpoint is not enabled
 */
function findOperation(spec, operationId) {
  return Object.values(spec.paths)
    .flatMap(item => Object.values(item))
    .find(operation => operation?.operationId === operationId)
}

/**
 * Tells whether an operation can be used without authentication.
 *
 * @param {Object} operation OpenAPI Operation Object
 * @returns {boolean} true if no authentication is required
 */
function isPublic({ security }) {
  return Array.isArray(security) && (security.length === 0 || security.some(requirement => !Object.keys(requirement).length))
}

/**
 * Builds the JSON Schema of tool input from selected query parameters of an operation.
 *
 * @param {Object} spec OpenAPI Description
 * @param {Object} operation OpenAPI Operation Object
 * @param {Object} definition tool definition with `parameters` and optional `required`
 * @returns {Object} JSON Schema of type object
 * @throws {Error} if a parameter is not a query parameter of the operation
 */
export function buildInputSchema(spec, operation, { parameters: names, required = [] }) {
  const parameters = operation.parameters
    .map(parameter => parameter.$ref ? spec.components.parameters[parameter.$ref.split("/").pop()] : parameter)
    .filter(parameter => parameter.in === "query")

  const properties = {}
  for (const name of names) {
    const parameter = parameters.find(candidate => candidate.name === name)
    if (!parameter) {
      throw new Error(`Query parameter ${name} not found in operation ${operation.operationId}`)
    }
    properties[name] = { ...parameter.schema, description: parameter.description }
  }
  properties.limit &&= { ...properties.limit, default: defaultLimit }

  return { type: "object", properties, required, additionalProperties: false }
}

/**
 * Runs a tool and converts its result into an MCP tool result.
 *
 * @param {Object} tool tool definition
 * @param {Object} services services of jskos-server
 * @param {Object} args validated tool arguments
 * @param {Function} log logging function of the configuration
 * @returns {Promise<Object>} MCP CallToolResult
 */
async function callTool(tool, services, args, log) {
  const items = cleanJSON(await tool.query(services, { limit: defaultLimit, ...args }))
  const isFullRecord = Boolean(tool.fullRecordParameter && args[tool.fullRecordParameter])
  const result = {
    total: items.totalCount ?? items.length,
    offset: args.offset ?? 0,
    count: items.length,
    items: isFullRecord ? items : items.map(tool.summarize),
  }
  log(`MCP ${tool.name} ${JSON.stringify(args)}: ${result.count} of ${result.total} results`)
  return { content: [{ type: "text", text: JSON.stringify(result) }] }
}

/**
 * Creates the request handler of the MCP endpoint (Streamable HTTP, stateless).
 *
 * Only tools whose operation is enabled and publicly readable are offered.
 *
 * @param {Object} config jskos-server configuration
 * @param {Object} spec OpenAPI Description of all enabled endpoints
 * @returns {Function} Express request handler
 */
export function createMcpEndpoint(config, spec) {
  const services = createServices(config)
  const tools = toolDefinitions.flatMap(definition => {
    const operation = findOperation(spec, definition.operationId)
    if (!operation || !isPublic(operation)) {
      return []
    }
    return [{
      ...definition,
      description: definition.description(config.title),
      inputSchema: fromJsonSchema(buildInputSchema(spec, operation, definition)),
    }]
  })
  if (!tools.length) {
    config.warn("MCP endpoint enabled, but no publicly readable endpoints are available for its tools.")
  }

  const createServer = () => {
    const server = new McpServer(
      { name: info.name, title: config.title, version: info.version },
      { instructions: buildInstructions(config.title) },
    )
    for (const tool of tools) {
      server.registerTool(tool.name, {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: { readOnlyHint: true, openWorldHint: false },
      }, args => callTool(tool, services, args, config.log))
    }
    return server
  }

  return toNodeHandler(createMcpHandler(createServer))
}
