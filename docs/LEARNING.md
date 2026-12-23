# How ReplyDesk learns from reviews

Mark a conversation **Useful** to see more like it or **Irrelevant** to push similar conversations down the inbox. Use **Too generic**, **Too promotional**, **Wrong voice** or **Too long** to improve future drafts. Skipping and archiving give no negative signal. The latest rating replaces the previous one. Clearing a rating lets an eligible approval count again.

Learning is local to each brand and on by default. It changes inbox order, writing guidance and the selection of approved examples. It cannot change brand rules, label a conversation as high intent, approve or send replies, call paid services, rewrite code or train model parameters. You still review every draft.

## What changes the score

ReplyDesk checks the latest 240 distinct conversations with an approval or review event in the past 90 days. It applies the brand's current topics and exclusions. Each conversation contributes at most one relevance vote. An explicit relevance rating takes priority. Otherwise, the strongest applicable result below counts.

| Evidence | Vote |
| --- | ---: |
| Irrelevant | −1 |
| Useful | +1 |
| Published with a conversion or a won lead | +1 |
| Published with at least one response | +0.8 |
| Approved or published after editing a generated reply | +0.65 |
| Other current approval or publication with an approval record | +0.45 |

Results require a recent approval. [Imported totals](OUTCOMES.md) override each corresponding manual metric. Multiple conversions count once. Visits, engagement, revenue and spend have no effect. Reported outcomes depend on your attribution and may reflect which conversations you chose to answer.

Each tracked topic and recognized platform needs three distinct votes before it can affect ranking. General topics and Other platforms are skipped. A vote's weight halves every 30 days from its review or approval. ReplyDesk divides the weighted vote total by the sum of those weights plus three neutral votes, then scales and rounds to whole points. Topics contribute up to 7 points in either direction and platforms up to 3. Scores stay between 0 and 100. Excluded conversations stay at zero.

For example, three fresh **Useful** reviews about paper on Reddit can give another Reddit conversation about paper a 6-point boost. The score explanation shows the change and how many conversations supported each part. Small, mixed or older samples can round to zero.

## What changes the writing

Writing feedback never penalizes a topic. A concern needs at least three conversations and at least 20% of the combined **Useful** and writing ratings in the review window. Up to two frequent concerns select fixed instructions, such as a request for two short sentences. Freeform text cannot become an instruction through a rating.

Approved replies remain a separate source of examples. ReplyDesk filters out irrelevant conversations and replies with a writing complaint after their last approval. Approving a correction makes it eligible again. The existing checks on current approval, exclusions and contact information still apply.

## Controls

- **Pause** returns to the base ranking and stops using learned guidance and approved examples. Reviews still accumulate.
- **Resume** uses eligible history again.
- **Reset** starts fresh for this brand and preserves activity history. Earlier approvals, examples and feedback stop contributing.
- **Restore** undoes the last reset and keeps newer feedback. The normal recency limits still apply.

## Local API

Use an authenticated GET to `/api/brands/{id}/learning` for counts, active adjustments, guidance and control state. The `samples` count is the number of relevance votes. Counts of approvals, outcomes and explicit reviews can overlap. An authenticated JSON POST to the same endpoint accepts `{"action":"pause"}`, `resume`, `reset` or `restore` in the action field and returns the updated summary.

To rate a conversation, send its current ID and revision. Use an empty string for `reason` to clear feedback. The server rejects stale item revisions and unknown reasons.

```json
{"action":"feedback","item":"f123456789ab4def8123456789abcdef","revision":2,"reason":"Too long"}
```

Run `python -m unittest discover -s desk -p test_adaptive.py` from the checkout for offline tests with synthetic reviews.
