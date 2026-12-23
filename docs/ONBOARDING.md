# Start a brand from a website or text

Open **New brand**. You can enter just the name and select **Create brand**. For a head start, open **Start from a website or pasted text**.

1. Enter a public homepage and select **Read website**. For offline use, paste up to 16,000 characters and select **Use pasted text**. Only the option you choose is processed.
2. Check the name, description and topics. Open **More brand details** to inspect the website, products, audience, competitors, style and FAQ hints. Correct or remove anything you would not use in a reply. Website copy can contain inaccurate claims or unwanted instructions.
3. Use **Undo suggestions** to remove autofilled values while keeping your edits. Select **Create brand** to save the profile. Closing the dialog discards the draft.

## What makes a good excerpt

Paste public copy from an About page, product description or FAQ. Keep each question and answer on consecutive lines. Optional labels give you more control.

    Brand: Cedar Studio
    Website: cedar.example.org
    Description: We print posters for artists.
    Products: Posters, printed proofs
    Audience: Independent artists
    Topics: art prints, paper
    Style: Friendly, practical
    Can I request a proof?
    We provide a printed proof on request.

ReplyDesk uses page metadata, headings, excerpts and frequent words. It can suggest short sentences based on the text. Competitor names require an explicit `Competitors` label. Missing information can stay blank. Extraction works locally without a model, API key or paid service. The paste option never opens links, even a labeled website.

## Homepage limits

**Read website** sends one public HTTPS homepage request from the ReplyDesk host. The site sees that connection. Enter a domain or the homepage URL on port 443. Logins, query strings, paths beyond the homepage, IP literals and private network destinations are unsupported. The reader checks all DNS answers and connects directly to a checked address with TLS hostname verification. A single HTTPS redirect between a domain and its www form gets a fresh check.

The reader accepts up to 768 KiB of uncompressed HTML. It waits up to 12 seconds and allows two concurrent website reads. It sends no account credentials or cookies, runs no JavaScript and follows no page links. For a blocked, oversized, compressed or dynamically rendered page, paste a public excerpt. Leave out personal details and secrets.

The authenticated `POST /api/onboarding` route accepts either `{"url":"https://example.org/"}` or `{"text":"Brand: Cedar Studio"}`. It returns an editable profile, source and review notes. This request writes no brand, starts no discovery and publishes nothing. Only the profile fields submitted through **Create brand** are saved.
