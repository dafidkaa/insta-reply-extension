# Finding and reviewing opportunities

ReplyDesk ranks locally using text and metadata from the selected brand. Scoring and trend analysis run without an AI model or a paid provider. The score is a review priority, never a probability or confirmed lead. Open a conversation to inspect its six base factors and any [learned adjustment](LEARNING.md). The [account goal](TODAY.md) determines which fresh items are prioritized.

| Factor | Maximum | Basis |
| --- | ---: | --- |
| Relevance | 30 | Tracked keyword or competitor name. Otherwise ten points per shared product or FAQ term up to twenty. |
| Intent | 25 | Buying language or competitor complaint, 18 for a recommendation request or a question about comparing or switching competitors, eight for a problem. Capped at eight without a keyword, competitor or two shared expertise terms. |
| Freshness | 15 | Fifteen divided by one plus age in days, rounded. Manual captures use capture time. |
| Visibility | 10 | Integer part of log base two of reach plus one. Feed points are a visibility proxy. |
| Audience | 10 | Target creator handle or shared audience vocabulary. |
| Contribution | 10 | Shared product or FAQ vocabulary. Otherwise five for a question, recommendation request or problem. |

The High intent card includes unhandled New items up to 48 hours old with strong relevance and buying, competitor complaint, competitor comparison, switching or recommendation cues. A few negative and promotional phrases suppress the flag. New additions and the top suggested review use the last 24 hours of imports. The top suggestion skips conversations already handled.

Keywords are literal and normalized for case, common accents, width and whitespace. The keyword AI matches #AI and skips mail. Japanese, Chinese and Thai terms can match inside continuous text. Creator handle matching ignores an initial @. The first matching keyword in brand order supplies the topic, followed by competitor names. Exclusion terms deliberately match even inside longer words. Choose specific exclusions to avoid overblocking. A match sets the score to zero and blocks AI generation. The app also withholds generated alternatives that contain an exclusion term.

Buying and recommendation patterns include English, Spanish, French, German, Dutch, Italian and Portuguese cues. They cannot reliably resolve irony, negation, every inflection or word sense. Check the original discussion before acting. Choose keywords in the languages your audience uses.

## Rising topics

The dashboard compares two rolling 24-hour windows using source timestamps when provided. A topic needs at least three distinct texts in the newest window and at least twice as many as in the previous one. Counts deduplicate normalized post text within each window. Excluded items and the generic General group are omitted. These are trends in the brand's own collected conversations. Feed selection, capture gaps and backfills affect results.

## Learning from edits

For each generation the app examines up to 60 recent approvals from the same brand. Only current Approved and Published text is eligible. An edited sample differs from both generated alternatives. Handwritten and edited samples rank ahead of unchanged AI copy. Among equivalent samples, the app favors matching platforms, account labels, topics and then recent approvals. It supplies up to three examples to the local model. After at least three distinct samples, median reply length and the proportion ending in a question also guide the model.

Only the latest approved wording of a conversation can be selected. Repeated wording counts once. Samples matching current exclusions, common URLs, handles and phone-like contact strings are skipped. These checks cannot identify every personal detail. Keep approved text safe for reuse inside that brand.

Reopen or archive an approved item to remove it from future style references. Published copy is locked. The activity log still records past approvals. No model weights are trained or shared between brands. The app recomputes these preferences on request.
