import { findProse, type SearchRequest } from './find'

self.onmessage = ({ data }: MessageEvent<SearchRequest>) => self.postMessage(findProse(data))
