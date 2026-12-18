import {ux} from '@oclif/core/ux'

import parseKeyValue from './key-value-parser.js'

// `hux.table`'s generic constraint requires an index signature, which a
// declared `interface` doesn't structurally provide — this mapped type
// produces a fresh object type that does.
export type TableRow<T> = {[K in keyof T]: T[K]}

export function huxTableNoWrapOptions(noWrap: boolean): {
  maxWidth: 'none' | undefined
  overflow: 'truncate' | 'wrap'
} {
  return {
    maxWidth: noWrap ? 'none' : undefined,
    overflow: noWrap ? 'truncate' : 'wrap',
  }
}

export const constructSortFilterTableOptions = (flags: {filter?: string; sort?: string}, tableColumns: Record<string, any>) => {
  const {filter, sort} = flags
  const columnNames = new Set(Object.keys(tableColumns).map(key => key.toLowerCase()))
  const tableOptions: Record<string, any> = {}

  if (filter) {
    const {key, value} = parseKeyValue(filter)
    const lowerCaseKey = key.toLowerCase()
    if (!value) {
      throw new Error('Filter flag has an invalid value')
    }

    if (!columnNames.has(lowerCaseKey)) {
      throw new Error(`Invalid filter key: ${key}`)
    }

    tableOptions.filter = (row: Record<string, any>) => row[lowerCaseKey] === value
  }

  if (sort) {
    const lowerCaseSort = sort.toLowerCase()
    if (!columnNames.has(lowerCaseSort)) {
      throw new Error(`Invalid sort key: ${sort}`)
    }

    tableOptions.sort = lowerCaseSort
  }

  return tableOptions
}

const escapeCSV = (value: string) => {
  const needsEscaping = /["\n\r,]/.test(value)
  return needsEscaping ? `"${value.replaceAll('"', '""')}"` : value
}

const getValue = (row: Record<string, any>, key: string, tableColumns: Record<string, any>, config?: Record<string, any>) => {
  const columnConfig = config ?? tableColumns[key]
  return columnConfig?.get?.(row) ?? row[key] ?? ''
}

export const outputCSV = (tableData: Record<string, any>[], tableColumns: Record<string, any>) => {
  const columns = Object.entries(tableColumns)
  const columnHeaders = columns.map(([key, config]) => config.header || key)
  ux.stdout(columnHeaders.join(','))

  for (const row of tableData) {
    const formattedRow = columns.map(([key, config]) => escapeCSV(getValue(row, key, tableColumns, config)))
    ux.stdout(formattedRow.join(','))
  }
}

export const constructTableColumns = (allTableColumns: Record<string, any>, baseColumnNames: string[], extended: boolean, columns?: string) => {
  const tableColumns: Record<string, any> = {}

  if (columns) {
    const columnsArray = columns.split(',')
    if (columnsArray.length === 0) {
      throw new Error('Column flag has no column names')
    }

    for (const column of columnsArray) {
      const lowerCaseColumn = column.toLowerCase()
      if (!allTableColumns[lowerCaseColumn]) {
        throw new Error(`Column flag has an invalid column name: ${column}`)
      }

      tableColumns[lowerCaseColumn] = allTableColumns[lowerCaseColumn]
    }

    return tableColumns
  }

  if (extended) {
    return allTableColumns
  }

  for (const column of baseColumnNames) {
    tableColumns[column] = allTableColumns[column]
  }

  return tableColumns
}
