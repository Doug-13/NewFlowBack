type StepField = { metadata_definition_id: string; is_read_only: boolean }
type StoredValue = { metadata_definition_id: string; value: unknown }

const canonical = (value: unknown): string => {
  if (value === undefined || value === null || value === '') return 'null'
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** Campos enviados que mudariam de valor sem permissao. Sem campos na etapa, so o autor preenche.
 * O formulario reenvia todos os campos, entao valor igual nao conta. */
export function findBlockedFields(input: {
  submitted: { metadataDefinitionId: string; value?: unknown }[]
  stepFields: StepField[]
  storedValues: StoredValue[]
  isAuthor: boolean
}): string[] {
  const readOnly = new Map(input.stepFields.map((field) => [field.metadata_definition_id, field.is_read_only]))
  const stored = new Map(input.storedValues.map((item) => [item.metadata_definition_id, item.value]))
  return input.submitted
    .filter((item) => {
      const writable = readOnly.has(item.metadataDefinitionId)
        ? readOnly.get(item.metadataDefinitionId) === false
        : input.isAuthor && !input.stepFields.length
      return !writable && canonical(item.value) !== canonical(stored.get(item.metadataDefinitionId))
    })
    .map((item) => item.metadataDefinitionId)
}
