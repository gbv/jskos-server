import express from "express"
import { Authenticator } from "./authenticator.js"

/**
 * Wraps an Express Router with documentation and authenticator middleware.
 */
export class Router {

  constructor(config) {
    this.router = express.Router()
    this.authenticator = new Authenticator(config)
    this.spec = {} // OpenAPI Paths Object
  }

  /**
   * Returns middleware to authenticate.
   *
   * @param {boolean} required Whether authentication is required or not
   */
  authenticate(required) {
    return this.authenticator.authenticate(required)
  }

  /**
   * Registers an endpoint operation.
   *
   * @param {string} method HTTP method in lowercase
   * @param {string} path Express path of the endpoint
   * @param {Object|string} operation operation summary and optional `auth` flag
   * @param {function*} [callback] callback functions (`(req, res) => ...`) to process requests
   */
  endpoint(method, path, operation, ...callback) {
    this.about(method, path, operation)
    this.router[method](path, ...callback)
  }

  /**
   * Adds documentation of an endpoint operation.
   *
   * @param {string} method HTTP method in lowercase
   * @param {string} path Express path of the endpoint
   * @param {Object|string} operation operation summary and optional `auth` flag
   * @param {Object} [additions] fields to add to the operation, with `parameters` appended to existing ones
   */
  about(method, path, operation, { parameters = [], ...additions } = {}) {
    path = path.replace(":_id","{id}")
    if (typeof operation === "string") {
      operation = { summary: operation }
    }
    operation = { ...operation, ...additions }
    if (parameters.length) {
      operation.parameters = [...operation.parameters ?? [], ...parameters]
    }
    ;(this.spec[path] ??= {})[method] = operation
  }
}
