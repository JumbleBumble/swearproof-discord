import { REVIEW_PREFIX } from './log.js';
import type { ReviewInteraction } from './review.js';

const COMPONENTS_V2 = 1 << 15;
const ACTION_ROW = 1;
const TEXT_DISPLAY = 10;

/** Remove review buttons at any depth, keeping the rest of a custom card. */
function strip(component: any): any {
    const data = component?.toJSON?.() ?? component;
    if (data?.custom_id?.startsWith(REVIEW_PREFIX)) return null;
    if (data?.accessory?.custom_id?.startsWith(REVIEW_PREFIX)) {
        return data.components;
    }
    if (!data?.components) return data;
    const components = data.components.flatMap((c: any) => strip(c) ?? []);
    if (data.type === ACTION_ROW && !components.length) return null;
    return { ...data, components };
}

/** The edit that marks a card as handled. */
export function resolvedCard(
    card: ReviewInteraction['message'],
    outcome: string,
) {
    const text = outcome.slice(0, 1_900);
    const components = (card?.components ?? []).flatMap((c) => strip(c) ?? []);
    const allowedMentions = { parse: [] };
    return card?.flags?.has(COMPONENTS_V2)
        ? {
              components: [
                  ...components,
                  { type: TEXT_DISPLAY, content: text },
              ],
              allowedMentions,
          }
        : { content: text, components, allowedMentions };
}
