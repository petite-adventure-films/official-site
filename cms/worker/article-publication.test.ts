import {test,expect} from 'vitest';
import {emptyArticleDraft} from '../src/features/articles/draft';
import {prepareArticlePublication} from './article-publication';
import type {Database} from './repositories/content-drafts';
const watch='https://www.youtube.com/watch?v=abcdefghijk';
function db(original?: string): Database {
 return {prepare(sql:string){return {bind(){return this;},async first(){return (sql.includes('sqlite_master') ? original ? {name:'wordpress_article_imports'} : null : original ? {source_row:JSON.stringify({candidate:{youtubeId:original}})} : null) as never;},async all(){return {results:[]};},async run(){throw Error('unexpected_write');}};}};
}
test('normalizes only the unchanged imported watch URL without mutating the saved draft',async()=>{
 const draft={...emptyArticleDraft('video'),title:'Video',youtubeId:watch};
 const result=await prepareArticlePublication(db(watch),'video',draft,'test-id');
 expect(result.content.youtubeId).toBe('abcdefghijk');expect(draft.youtubeId).toBe(watch);
});
test('rejects new, changed, or ambiguous watch URLs instead of dropping their parameters',async()=>{
 const draft={...emptyArticleDraft('video'),title:'Video',youtubeId:watch};
 await expect(prepareArticlePublication(db(),'video',draft,'test-id')).rejects.toThrow('invalid_article_publication');
 await expect(prepareArticlePublication(db(watch+'x'),'video',draft,'test-id')).rejects.toThrow('invalid_article_publication');
 for(const value of [watch+'&t=30',watch+'#t=30',watch.replace('www.youtube.com','example.com'),watch+'&v=12345678901']) {
  await expect(prepareArticlePublication(db(value),'video',{...draft,youtubeId:value},'test-id')).rejects.toThrow('invalid_article_publication');
 }
});
