import {existsSync,readFileSync} from 'node:fs'
import {addonPath} from '../../services/addon-path.mjs'
import {loadGnmBytes} from '../../src/gnm/index.js'

export const file=addonPath('body/gnm.bin'),skip=!existsSync(file)&&'The GNM body is not installed.'
export const body=skip?null:loadGnmBytes(readFileSync(file))
