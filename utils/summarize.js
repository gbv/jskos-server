const preferredLanguages = ["de", "en"]
const maxDefinitionLength = 300
const conceptSchemeType = "http://www.w3.org/2004/02/skos/core#ConceptScheme"

/**
 * Returns the value of a language map in the first preferred language, or in any language.
 *
 * @param {Object} [languageMap] JSKOS language map
 * @returns {*} value in the chosen language, or undefined if the map is missing or empty
 */
function pickLanguage(languageMap) {
  if (!languageMap) {
    return undefined
  }
  const language = preferredLanguages.find(candidate => candidate in languageMap) ?? Object.keys(languageMap)[0]
  return languageMap[language]
}

/**
 * Shortens a text to a maximum length, marking the cut with an ellipsis.
 *
 * @param {string} text text to shorten
 * @param {number} maxLength maximum length including the ellipsis
 * @returns {string} the text, shortened if needed
 */
function truncate(text, maxLength) {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text
}

/**
 * Removes undefined values and empty arrays from an object.
 *
 * @param {Object} object object to clean
 * @returns {Object} object without empty values
 */
function withoutEmptyValues(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) =>
    value !== undefined && !(Array.isArray(value) && value.length === 0),
  ))
}

/**
 * Reduces a JSKOS concept scheme to the fields needed to identify and compare it.
 *
 * Full registry records (e.g. from BARTOC) contain long definitions, addresses and
 * administrative data that fill the context of a language model without helping it.
 *
 * @param {Object} scheme JSKOS concept scheme
 * @returns {Object} compact summary of the concept scheme
 */
export function summarizeScheme(scheme) {
  const definition = pickLanguage(scheme.definition)?.[0]
  return withoutEmptyValues({
    uri: scheme.uri,
    notation: scheme.notation,
    prefLabel: scheme.prefLabel,
    altLabel: scheme.altLabel,
    type: scheme.type?.filter(type => type !== conceptSchemeType),
    languages: scheme.languages,
    publisher: scheme.publisher?.map(({ uri, prefLabel }) => withoutEmptyValues({ uri, label: pickLanguage(prefLabel) })),
    license: scheme.license?.map(({ uri }) => uri),
    subject: scheme.subject?.map(({ uri, notation }) => withoutEmptyValues({ uri, notation })),
    url: scheme.url,
    definition: definition && truncate(definition, maxDefinitionLength),
  })
}
