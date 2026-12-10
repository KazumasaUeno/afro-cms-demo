// 段階 5〜8 U-B: CMS の関数（functions/src/index.ts の `export * from './cms'` から公開される。9 本）
export {
  saveCmsPage, transitionCmsPage, finalizeCmsAsset, deleteCmsAsset, setPublishTarget, retryPublish, deliverCmsPublishTask, cmsTick, runCmsTickNow,
} from './callables';
