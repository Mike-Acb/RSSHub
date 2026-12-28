import assert from 'node:assert/strict';

import { expect, test, vi } from 'vitest';

import { config } from '@/config';
import { route } from '@/routes/twitter/user';
import { toRFC822 } from '@/utils/time';

const tweet = (id: string, text = id) => ({
    id_str: id,
    created_at: toRFC822(Temporal.Instant.fromEpochMilliseconds(Number(id) * 1000)),
    full_text: text,
    entities: { urls: [] },
    user: { name: 'Writer', screen_name: 'writer', profile_image_url_https: 'https://example.com/writer.png' },
});
vi.mock('@/routes/twitter/api', () => {
    const api = {
        init: () => {},
        getUser: () => ({ name: 'Writer', screen_name: 'writer', profile_image_url: 'https://example.com/avatar_normal.jpg' }),
        getUserTweets: () => [tweet('300'), tweet('100')],
        getUserTweetsAndReplies: () => [{ ...tweet('200', 'reply'), in_reply_to_screen_name: 'friend', in_reply_to_status_id_str: '150' }, tweet('100')],
        getUserTweet: () => [tweet('50', 'thread root'), { ...tweet('150', 'direct parent'), in_reply_to_status_id_str: '50' }],
    };
    return { default: api, credentialsApi: api, hasCredentials: true };
});

const requestFeed = async (routeParams: string) => {
    const feed = await route.handler({ req: { param: (key: string) => (key === 'id' ? 'writer' : routeParams) } } as unknown as Parameters<typeof route.handler>[0]);
    assert.ok(feed && 'item' in feed && feed.item);
    return { ...feed, item: feed.item };
};

const feedOptions =
    'includeReplies=1&detail=1&readable=1&authorNameBold=1&showAuthorInTitle=1&showAuthorInDesc=1&showQuotedAuthorAvatarInDesc=1&showAuthorAvatarInDesc=1&showEmojiForRetweetAndReply=1&showRetweetTextInTitle=0&addLinkForPics=1&showTimestampInDescription=1&showQuotedInTitle=1&heightOfPics=150';

const withWebApi = async (run: () => Promise<void>) => {
    const authToken = config.twitter.authToken;
    try {
        config.twitter.authToken = ['token'];
        await run();
    } finally {
        config.twitter.authToken = authToken;
    }
};

test('renders a feed URL copied with HTML-escaped separators exactly like the original URL', () =>
    withWebApi(async () => {
        const original = await requestFeed(feedOptions);
        const description = original.item.find((item) => item.link?.endsWith('/status/200'))?.description;
        assert.ok(description);
        expect(description).toContain('<blockquote');
        expect(description.indexOf('direct parent')).toBeLessThan(description.indexOf('thread root'));
        expect(await requestFeed(feedOptions.replaceAll('&', '&amp;'))).toEqual(original);
    }));

test('ignores a line break copied into a feed option name', () =>
    withWebApi(async () => {
        const original = await requestFeed(feedOptions);
        expect(original.item[0].description).toContain("<img width='48' height='48' src='https://example.com/writer.png'");
        expect(await requestFeed(feedOptions.replace('showAuthorAvatarInDesc', 'showAuthor\nAvatarInDesc'))).toEqual(original);
    }));

test('rejects conversation detail without a GraphQL-capable API', async () => {
    const authToken = config.twitter.authToken;
    const thirdPartyApi = config.twitter.thirdPartyApi;
    try {
        config.twitter.authToken = undefined;
        config.twitter.thirdPartyApi = undefined;
        const ctx = { req: { param: (key: string) => (key === 'id' ? 'writer' : 'includeReplies=1&detail=1') } } as unknown as Parameters<typeof route.handler>[0];
        await expect(route.handler(ctx)).rejects.toThrow('detail requires Twitter Web API or a third-party GraphQL API');
    } finally {
        config.twitter.authToken = authToken;
        config.twitter.thirdPartyApi = thirdPartyApi;
    }
});

test('ignores detail for a user timeline without replies or GraphQL authentication', async () => {
    const authToken = config.twitter.authToken;
    const thirdPartyApi = config.twitter.thirdPartyApi;
    try {
        config.twitter.authToken = undefined;
        config.twitter.thirdPartyApi = undefined;
        const ctx = { req: { param: (key: string) => (key === 'id' ? 'writer' : 'detail=1') } } as unknown as Parameters<typeof route.handler>[0];
        const feed = await route.handler(ctx);
        expect(feed).toMatchObject({ item: [{ title: '300' }, { title: '100' }] });
    } finally {
        config.twitter.authToken = authToken;
        config.twitter.thirdPartyApi = thirdPartyApi;
    }
});
