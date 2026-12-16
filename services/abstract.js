import { Service } from "./service.js"
import jskos from "jskos-tools"
import { bulkOperationForEntities } from "../utils/utils.js"
import { InvalidBodyError, MalformedRequestError, MalformedBodyError, EntityNotFoundError, DatabaseAccessError } from "../errors/index.js"
import { toOpenSearchSuggestFormat } from "../utils/searchHelper.js"

export const escapeRegExp = string => string.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")

export const getPath = (obj, path) => {
  for (let field of path.split(".")) {
    if (typeof obj === "object") {
      obj = obj[field]
    }
  }
  return obj
}


/**
 * Maps query parameters to the JSKOS fields they filter by, multiple values separated by `|`.
 */
export const commonFields = {
  // JSKOS Resource fields:
  type: "type",
  // TODO: created, issued, modified, creator...
  source: "source.uri",
  publisher: "publisher.uri",
  partOf: "partOf.uri",
  // JSKOS Item fields:
  url: "url",
  notation: "notation",
  // TODO: labels, notes, examples
  startDate: "startDate",
  endDate: "endDate",
  // TODO: relatedDates
  startPlace: "startPlace.uri",
  endPlace: "endPlace.uri",
  place: "place.uri",
  replacedBy: "replacedBy.uri",
  basedOn: "basedOn.uri",
  subject: "subject.uri",
  subjectOf: "subjectOf.uri",
  depiction: "depiction",
  // TODO: media
  tool: "tool.uri",
  issue: "issue.uri",
  issueTracker: "issueTracker.uri",
  guidelines: "guidelines.uri",
  version: "version",
  versionOf: "versionOf.uri",
  // JSKOS Concept Scheme fields:
  namespace: "namespace",
  // Other fields
  license: "license.uri",
}

export class AbstractService extends Service {

  // DELETE

  // Low-level database delete an item by its internal id
  async deleteItem({ existing }) {
    const result = await this.model.deleteOne({ _id: existing._id })
    if (!result.deletedCount) {
      throw new DatabaseAccessError()
    }
  }

  // READ

  // Low-level database lookup an item by its id
  async retrieveItem(_id) {
    return this.model.findOne({ _id }).lean()
  }

  // High-level lookup an item. Throws an error on failure
  async getItem(id) {
    if (!id) {
      throw new MalformedRequestError()
    }
    const item = await this.retrieveItem(id)
    if (!item) {
      throw new EntityNotFoundError(null, id)
    }
    return item
  }

  // SEARCH

  // high level access
  async searchItems({ search, voc }) {
    // Don't try to search for an empty query
    if (!search) {
      return []
    }
    // Prepare search query for use in regex
    const searchRegExp = new RegExp(`^${escapeRegExp(search).toUpperCase()}`)
    let query, queryOr = [{ _id: search }]
    // let projectAndSort = {}
    if (search.length > 2) {
      // Use text search for queries longer than two characters
      queryOr.push({
        $text: {
          $search: "\"" + search + "\"",
        },
      })
      // Projekt and sort on text score
      // projectAndSort = { score: { $meta: "textScore" } }
    }
    if (search.length <= 2) {
      // Search for notations specifically for one or two characters
      queryOr.push({
        _keywordsNotation: {
          $regex: searchRegExp,
        },
      })
    }
    if (search.length > 1) {
      // Search _keywordsLabels
      // TODO: Rethink this approach.
      queryOr.push({ _keywordsLabels: { $regex: searchRegExp } })
    }
    // Also search for exact matches with the URI (in field _id)
    query = { $or: queryOr }
    // Filter by scheme uri
    if (voc && this.schemeService) {
      let uris
      // Get scheme from database
      let scheme = await this.schemeService.getScheme(voc)
      if (scheme) {
        uris = [scheme.uri].concat(scheme.identifier || [])
      } else {
        uris = [query.uri]
      }
      query = { $and: [query, { $or: uris.map(uri => ({ "inScheme.uri": uri })) }] }
    }
    let results = await this.model.find(query).lean()
    let _search = search.toUpperCase()
    // Prioritize results
    for (let result of results) {
      let priority = 100
      if (result.notation && result.notation.length > 0) {
        let _notation = jskos.notation(result).toUpperCase()
        // Shorter notation equals higher priority
        priority -= _notation.length
        // Notation equals search means highest priority
        if (_search == _notation) {
          priority += 1000
        }
        // Notation starts with serach means higher priority
        if (_notation.startsWith(_search)) {
          priority += 150
        }
      }
      // prefLabel/altLabel equals search means very higher priority
      for (let [labelType, factor] of [["prefLabel", 2.0], ["altLabel", 1.0], ["creator.prefLabel", 0.8], ["definition", 0.7]]) {
        let labels = []
        // Collect all labels
        for (let label of Object.values(getPath(result, labelType) ?? {})) {
          if (Array.isArray(label)) {
            labels = labels.concat(label)
          } else {
            labels.push(label)
          }
        }
        let matchCount = 0
        let priorityDiff = 0
        for (let label of labels) {
          let _label
          try {
            _label = label.toUpperCase()
          } catch (error) {
            this.error(label, error)
            continue
          }
          if (_search == _label) {
            priorityDiff += 100
            matchCount += 1
          } else if (_label.startsWith(_search)) {
            priorityDiff += 50
            matchCount += 1
          } else if (_label.indexOf(_search) > 0) {
            priorityDiff += 15
            matchCount += 1
          }
        }
        matchCount = Math.pow(matchCount, 2) || 1
        priority += priorityDiff * (factor / matchCount)
      }
      result.priority = priority
    }
    // Sort results first by priority, then by notation
    results = results.sort((a, b) => {
      if (a.priority != b.priority) {
        return b.priority - a.priority
      }
      if (a.notation && a.notation.length && b.notation && b.notation.length) {
        if (jskos.notation(b) > jskos.notation(a)) {
          return -1
        } else {
          return 1
        }
      } else {
        return 0
      }
    })
    return results
  }

  /**
   * Return a Promise with an array of suggestions in JSKOS format.
   */
  async search(query) {
    let search = query.query || query.search || ""
    let results = await this.searchItems({ search, voc: query.voc })
    const { limit, offset } = this._getLimitAndOffset(query)
    const searchResults = results.slice(offset, offset + limit)
    searchResults.totalCount = results.length
    return searchResults
  }

  /**
   * Returns a Promise with suggestions, either in OpenSearch Suggest Format or JSKOS (?format=jskos).
   */
  async getSuggestions(query) {
    const format = query.format || ""
    const results = await this.searchItems(query)
    if (format.toLowerCase() == "jskos") {
      // Return in JSKOS format with pagination
      const { limit, offset } = this._getLimitAndOffset(query)
      return results.slice(offset, offset + limit)
    }
    return toOpenSearchSuggestFormat({ query, results })
  }

  /**
   * Returns normalized limit and offset from query object for pagination.
   */
  _getLimitAndOffset(query) {
    return {
      limit: Number.isFinite(+query.limit) ? Math.max(0, +query.limit) : 100,
      offset: Number.isFinite(+query.offset) ? Math.max(0, +query.offset) : 0,
    }
  }

  /**
   * Execute query and add count.
   */
  async _queryItems(query, mongoQuery) {
    const { limit, offset } = this._getLimitAndOffset(query)
    const items = limit ? await this.model.find(mongoQuery).lean().skip(offset).limit(limit).exec() : []
    items.totalCount = await this._count(this.model, [{ $match: mongoQuery }])
    return items
  }

  /**
   * Retrieves items (default implementation, subclasses can override).
   */
  async queryItems(query) {
    const mongoQuery = this._commonFieldsQuery(query)
    return this._queryItems(query, mongoQuery)
  }

  /**
   * Build a MongoDB query from request query to filter by common JSKOS Item fields.
   */
  _commonFieldsQuery(query) {
    const criteria = []

    for (let key in commonFields) {
      if (query[key]) {
        const index = commonFields[key]
        const value = query[key]
        if (index.endsWith(".uri") && (value === "any" || value === "none")) {
          criteria.push({
            [index.replace(".uri", ".0")]: { $exists: value === "any" },
          })
        } else {
          const values = value.split("|").filter(s => s)
          if (values.length) {
            criteria.push({[index]: { $in: values }})
          }
        }
      }
    }

    if (query.languages) {
      const values = query.languages.split(",")
      criteria.push({ languages: { $in: values } })
    }

    return criteria.length ? { $and: criteria } : {}
  }


  // CREATE

  // Action performed before an item is written
  async preAdjustment(item) {
    if (typeof item !== "object") {
      throw new MalformedBodyError()
    }
    return item
  }

  async preCreateAdjustment(item, options) {
    return this.preAdjustment(item, options)
  }

  async preUpdateAdjustment(item, options) {
    return this.preAdjustment(item, options)
  }

  // Action performed after an item has been written
  async postAdjustmentsForItems(items) {
    return items
  }

  async postAdjustment(_uriOrId) {
  }

  async createItem({ bodyStream, bulk = false, bulkReplace = true, user, admin = false, scheme }) {
    let { items, isMultiple } = await this._readBodyStream(bodyStream)

    items = await Promise.all(items.map(item => {
      return this.preCreateAdjustment(item, { admin, user, bulk, scheme })
        .catch(error => {
          if (bulk) {
            return null
          }
          throw error
        })
    }))
    items = items.filter(Boolean)

    let response
    if (bulk) {
      // Use bulkWrite for most efficiency
      items.length && await this.model.bulkWrite(bulkOperationForEntities({ entities: items, replace: bulkReplace }))
      items = await this.postAdjustmentsForItems(items, { bulk })
      response = items.map(s => (s.uri ? { uri: s.uri } : { id: s.id }))
    } else {
      items = await this.model.insertMany(items, { lean: true })
      response = await this.postAdjustmentsForItems(items, { bulk })
    }

    return isMultiple ? response : response[0]
  }

  /**
   * Replace item in database and raise error on failure.
   */
  async _replaceItem(_id, item) {

    // Replace item
    const result = await this.model.replaceOne({ _id }, item)
    if (!result.matchedCount) {
      throw new EntityNotFoundError(`Item not found: ${_id}`)
    }
    if (!result.acknowledged) {
      throw new DatabaseAccessError()
    }

    // Adjustment hook
    await this.postAdjustment(_id)

    // Return the updated item
    item = await this.retrieveItem(_id)
    if (!item) {
      throw new DatabaseAccessError()
    }
    return item
  }

  /**
   * Returns the document count for a certain aggregation pipeline.
   * Uses estimatedDocumentCount() if possible (i.e. if the query is empty).
   *
   * @param {*} model a mongoose model
   * @param {*} pipeline an aggregation pipeline
   */
  async _count(model, pipeline=[{$match:{}}]) {
    if (pipeline.length === 1 && pipeline[0].$match && isQueryEmpty(pipeline[0].$match)) {
      // It's an empty query, i.e. we can use estimatedDocumentCount()
      return await model.estimatedDocumentCount()
    } else {
      // Use aggregation instead
      return (await model.aggregate(pipeline).count("count").exec())?.[0]?.count || 0
    }
  }

  /**
   * Converts a body stream into an array of items
   *
   * @param {NodeJS.ReadableStream} bodyStream - The body stream to convert.
   * @returns {Promise<{items: Array, isMultiple: boolean}>}
   */
  async _readBodyStream(bodyStream) {
    if (!bodyStream) {
      throw new MalformedBodyError("Failed to parse request")
    }

    let isMultiple = true
    bodyStream.on("isSingleObject", () => {
      isMultiple = false
    })

    const items = await new Promise((resolve, reject) => {
      const body = []
      bodyStream.on("data", item => {
        body.push(item)
      })
      bodyStream.on("end", () => {
        resolve(body)
      })
      bodyStream.on("error", err => {
        const error = new MalformedBodyError(err.message || "Failed to parse request")
        if (err.position) {
          error.position = err.position
        }
        reject(error)
      })
    })

    return { items, isMultiple }
  }

  /**
   * Initializes a collection by creating it if absent, removing any existing indexes,
   * and establishing the full set of required indexes.
   *
   * @param {Array} indexes - An array of [index, options] pairs.
   */
  async _createIndexes(indexes) {
    const model = this.model

    // Create collection if necessary
    try {
      await model.createCollection()
    } catch (error) {
      this.error(`Error creating collection for ${model.modelName}:`, error)
      // Ignore error
    }

    // Drop existing indexes
    try {
      await model.collection.dropIndexes()
    } catch (error) {
      this.error(`Error dropping indexes for ${model.modelName}:`, error)
      // Ignore error
    }

    for (const [index, options] of indexes) {
      try {
        await model.collection.createIndex(index, options)
      } catch (error) {
        this.error(`Error creating index for ${model.modelName}:`, error, index, options)
      }
    }
  }

  // should throw an error when item is invalid
  async validateItem(_item) {
  }

  preparePatch(body, forbiddenFields = []) {
    if (!body) {
      throw new InvalidBodyError()
    }

    const errors = []
    for (const field of [ "_id", "id", "uri", "created", "modified", ...forbiddenFields] ) {
      if (body[field]) {
        errors.push(`Field \`${field}\` can't be changed via PATCH.`)
      }
    }
    if (errors.length) {
      throw new InvalidBodyError(errors.join("\n"))
    }

    body.modified = new Date().toISOString()

    return body
  }
}

// Determines whether a query is actually empty (i.e. returns all documents). Only used in _count
export function isQueryEmpty(query) {
  for (let key in query) {
    // for $and and $or, value is an array
    if (key === "$and" || key === "$or") {
      for (let element of query[key]) {
        if (!isQueryEmpty(element)) {
          return false
        }
      }
    } else {
      return false
    }
  }
  return true
}
