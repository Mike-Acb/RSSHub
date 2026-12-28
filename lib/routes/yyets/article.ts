import { load } from 'cheerio';
import pMap from 'p-map';

import type { Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/parse-date';

const baseURL = 'https://www.yysub.cc';

export const route: Route = {
    path: '/article/:type?',
    categories: ['multimedia'],
    view: ViewType.Articles,
    example: '/yyets/article',
    parameters: {
        type: {
            description: '类型',
            options: [
                { value: 'all', label: '全部' },
                { value: 'news', label: '影视资讯' },
                { value: 'report', label: '收视快报' },
                { value: 'm_review', label: '人人影评' },
                { value: 't_review', label: '人人剧评' },
                { value: 'new_review', label: '新剧评测' },
                { value: 'recom', label: '片单推荐' },
            ],
            default: 'all',
        },
    },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['www.yysub.cc/article', 'www.yysub.cc/Article'],
            target: '/article',
        },
    ],
    name: '影视资讯',
    maintainers: ['wb121017405'],
    url: 'www.yysub.cc/article',
    handler,
    description: `| 全部 | 影视资讯 | 收视快报 | 人人影评  | 人人剧评  | 新剧评测    | 片单推荐 |
| ---- | -------- | -------- | --------- | --------- | ----------- | -------- |
|      | news     | report   | m\\_review | t\\_review | new\\_review | recom    |`,
};

async function handler(ctx) {
    const type = ctx.req.param('type');
    const url = new URL('/article', baseURL);
    if (type && type !== 'all') {
        url.searchParams.set('type', type);
    }

    const response = await got(url.href);
    const $ = load(response.data);

    const items = $('.article-list li')
        .toArray()
        .flatMap((element) => {
            const $item = $(element);
            const titleLink = $item.find('.fl-info h3 a');
            const href = titleLink.attr('href');
            if (!href) {
                return [];
            }

            const meta = $item.find('.fl-info .meta');
            const date = meta.text().match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/)?.[0];
            return [
                {
                    title: titleLink.text(),
                    link: new URL(href, url).href,
                    // Retain the GUID used by existing subscriptions before the domain change.
                    guid: new URL(href, 'https://yysub.net').href,
                    author: meta.find('a').text(),
                    pubDate: date ? parseDate(`${date.replace(' ', 'T')}:00+08:00`) : undefined,
                    category: $item.find('.fl-img .corner').text() || undefined,
                },
            ];
        });

    const item = await pMap(
        items,
        async (entry) => {
            const description = await cache.tryGet(entry.link, async () => {
                const detailResponse = await got(entry.link);
                const content = load(detailResponse.data)('.information-con');
                content.find('.ad, script').remove();
                return content.html() ?? undefined;
            });
            return { ...entry, description };
        },
        { concurrency: 5 }
    );

    return {
        title: `${$('.art-index-tit').text()} - 人人影视`,
        description: $('meta[name="description"]').attr('content'),
        link: url.href,
        item,
    };
}
