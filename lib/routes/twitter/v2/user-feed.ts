import { config } from '@/config';
import InvalidParameterError from '@/errors/types/invalid-parameter';
import { fallback, queryToBoolean } from '@/utils/readable-social';
import { parseDate, parseDateStrict } from '@/utils/time';

import type api from '../api';
import type { Article } from '../article';
import { expandConversationContext } from './web-api';

// Feed URLs copied from rendered XML keep `&amp;` separators, and copies of a wrapped terminal line gain line breaks.
export const parseRouteQuery = (routeParams: string | undefined) => new URLSearchParams(routeParams?.replaceAll(/&(?:amp;)+/g, '&').replaceAll(/\s/g, ''));

export const parseUserFeedDetail = (routeParams: string | undefined, includeReplies: boolean) => {
    const detail = fallback(undefined, queryToBoolean(parseRouteQuery(routeParams).get('detail')), false);
    if (includeReplies && detail && !config.twitter.authToken && !config.twitter.thirdPartyApi) {
        throw new InvalidParameterError('detail requires Twitter Web API or a third-party GraphQL API');
    }
    return detail;
};

export const mergeUserTimelines = <T extends { id_str?: string; conversation_id_str?: string; created_at: string; retweeted_status?: { id_str?: string; conversation_id_str?: string } }>(replies: T[], tweets: T[]): T[] => {
    const merged = new Map<string, T>();
    for (const tweet of tweets) {
        const id = tweet.id_str || tweet.conversation_id_str;
        if (id) {
            merged.set(id, tweet);
        }
    }
    for (const reply of replies) {
        const id = reply.id_str || reply.conversation_id_str;
        if (id) {
            merged.set(id, reply);
        }
    }
    return merged
        .values()
        .toArray()
        .filter((tweet) => {
            const originalId = tweet.retweeted_status?.id_str || tweet.retweeted_status?.conversation_id_str;
            return !originalId || !merged.has(originalId);
        })
        .map((tweet) => ({ tweet, time: (parseDate(tweet.created_at) ?? parseDateStrict(tweet.created_at, 'ddd MMM DD HH:mm:ss ZZ YYYY'))?.epochMilliseconds }))
        .toSorted((a, b) => (b.time ?? 0) - (a.time ?? 0))
        .map(({ tweet }) => tweet);
};

export const getUserTimeline = async (client: Pick<typeof api, 'getUserTweets' | 'getUserTweetsAndReplies' | 'getUserTweet'>, id: string, params: { count?: number }, includeReplies: boolean, detail: boolean) => {
    if (!includeReplies) {
        return await client.getUserTweets(id, params);
    }
    const replies = await client.getUserTweetsAndReplies(id, params);
    const tweets = await client.getUserTweets(id, params);
    const timeline = mergeUserTimelines(replies, tweets);
    return detail ? expandConversationContext(timeline, id, client.getUserTweet) : timeline;
};

interface QuotedStatus {
    user?: { name: string; screen_name: string; profile_image_url_https?: string };
    article?: Article;
    full_text?: string;
    text?: string;
    id_str?: string;
    conversation_id_str?: string;
    created_at: string;
}

interface AuthoredStatus extends QuotedStatus {
    user: NonNullable<QuotedStatus['user']>;
}

interface QuotedSelection {
    statuses: AuthoredStatus[];
    context: AuthoredStatus[];
    linkedQuote?: AuthoredStatus;
}

const noQuotes: QuotedSelection = { statuses: [], context: [] };

const isAuthored = (status?: QuotedStatus): status is AuthoredStatus => Boolean(status?.user?.name && status.user.screen_name);

// Quoted posts keep the upstream quote layout; reply parents are returned separately, nearest parent first.
export const selectQuotedStatuses = (item: { is_quote_status?: boolean; quoted_status?: QuotedStatus | QuotedStatus[]; conversation_context?: QuotedStatus[] }): QuotedSelection => {
    if (!item.is_quote_status && !item.conversation_context?.length) {
        return noQuotes;
    }
    const quoted: Array<QuotedStatus | undefined> = !item.is_quote_status || !item.quoted_status ? [] : Array.isArray(item.quoted_status) ? item.quoted_status : [item.quoted_status];
    const statuses = quoted.filter((status): status is AuthoredStatus => isAuthored(status));
    return { statuses, context: item.conversation_context?.toReversed().filter((status): status is AuthoredStatus => isAuthored(status)) ?? [], linkedQuote: statuses[0] };
};
