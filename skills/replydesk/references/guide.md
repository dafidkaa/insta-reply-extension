# ReplyDesk user guide

Review conversations from multiple brands, prepare replies with your chosen AI and decide what to send. Start with one question. You can try the full drafting workflow before connecting any social accounts.

## Your first reply

1. Open the **Open ReplyDesk** shortcut on the PC running ReplyDesk. It starts the service if necessary and signs you in. For a fresh install, run **python desk/desktop.py** from the project folder.
2. Select **Create brand**. Enter a name, or open **Start from a website or pasted text**. Check any suggested facts before saving. For another brand later, use the plus button beside the brand selector.
3. Click the **AI** button under the page title to check the provider and model. Choose **Test AI** to try a sample. If the workspace default works for you, you're ready to draft.
4. Choose **Go to inbox → Add conversation**. Pick a platform and paste a question you have permission to use. Try “How can I check the colors of a poster before printing 100 copies?” for a print business. Choose **Add to inbox**.
5. Open **Today**. Check the brand and account, select **Draft with AI**, compare the two versions and edit the answer. **Save draft** keeps it for later. **Approve & next** saves an approval locally. Nothing is sent.

**Try this in Codex** if you prefer to set up your first brand by chatting.

> $replydesk List my brands. If I have none, ask for my brand name, what I sell, who I help and how I want to sound. Show me the suggested profile before saving it.

## Switch drafting AI

The **AI** button below the page title shows the current provider. Click it from any page, or open **Connections → Drafting AI**. In Today, check the selected conversation’s brand before saving a change.

1. Choose **This brand** to change one brand or **Workspace** to change the default on the host PC. Before your first brand, the picker edits the workspace default.
2. Select **Basalt**, **Codex**, **Claude** or **Ollama**. Choose a model from the list. Use **Refresh models** after signing in or starting a local service.
3. **Test AI** is optional. It uses a fictional print question and shows a sample and elapsed time. Testing leaves your settings and conversations alone.
4. Choose **Save model** for the selected brand or **Set workspace default** for new brands and brands without a saved model. **Use workspace default** clears an individual brand’s choice.

**Local drafting.** Basalt and Ollama run on the ReplyDesk PC. Keep the chosen service running. The first generation can take longer while a model loads. ReplyDesk leaves your existing draft alone if the model fails.

**Cloud drafting.** Codex uses your ChatGPT sign-in in the Codex CLI. Claude uses Claude Code. If either is signed out, choose **Copy sign-in command**, run the command in a terminal on the ReplyDesk PC, finish signing in and refresh the list. Model access depends on your account.

**Before sending.** Selecting a model does not generate anything. The dashboard asks before a cloud request, which may use credits. A real draft sends conversation text or a post brief, brand facts, style guidance and examples. Codex may include your global instructions. Automatic background drafts pause while a cloud provider is selected. For browser captures, use the dashboard to confirm cloud drafting.

These choices control ReplyDesk drafts. Your open Codex or Claude chat keeps its own model. You can also switch through a trusted MCP client.

> $replydesk Show me which AI is selected and list the available models for Basalt, Codex and Claude. Make no changes.

> $replydesk Switch only [brand] to Codex. Show me the available models and let me pick one. Do not generate any drafts.

> $replydesk Have [brand] use the workspace default again.

> $replydesk Set the workspace default to Basalt. If there are multiple models, show the list and ask which one I want. Keep individual brand choices.

## Control with Codex

Use Codex on the computer running ReplyDesk. Open a new local chat and type **$replydesk** followed by your request. Replace [brand] with the exact brand name. Pick one of the examples below to get started.

### Read only

> $replydesk Show my brands and tell me which ones have open conversations. Make no changes.

> $replydesk For [brand], rank the five best conversations to answer today. Explain the goal and why each deserves attention. Do not draft anything.

> $replydesk For [brand], look for buying signals in saved conversations. Separate possible leads from people who need support.

### Save work locally

> $replydesk For [brand], save this question in the inbox for [platform]. Use the following text exactly. [paste question]

> $replydesk For [brand], draft replies to the three highest-priority New conversations that allow AI writing. Leave existing drafts alone and show me the alternatives for review.

**What Codex controls.** The 14 tools cover model selection and testing, brand lookup and updates, saving a conversation, searching saved items, reviewing the queue, generating reply drafts, reporting results, inspecting learning, checking listening health and reading weekly ideas. Generating again replaces a saved unapproved draft.

**What you control.** Use the dashboard for account connections, public searches, feedback, approvals and Postiz handoff. MCP cannot send messages or publish. Codex clients can receive data from the brands you ask about. Only use a trusted client and keep credentials out of chat.

## Brands and accounts

Select **Brand profile** to enter products, audience, tone, examples, languages and exclusions. Put one verified fact or FAQ per line in **Knowledge and FAQs**. Use comma-separated topics under **Listening**. These help rank incoming items. Choose **Save brand** after editing.

### Give each account a goal

**Audience** favors practical discussions, expertise and creators you track. **Sales** favors people choosing a product, comparing alternatives or asking for recommendations. **Support** favors problems and relevant questions. Choose the brand default, then override it for individual accounts under **Engagement goals**. Sales is the initial default.

### Choose how to connect

**Manual account.** In **Connections → Social accounts**, pick the platform and add the handle. This creates a label in ReplyDesk. It does not sign in or sync messages.

**Postiz.** Connect the network in Postiz first. In **Connections → Postiz**, enter the Postiz key directly in the dashboard and choose **Connect Postiz**. Select the intended channel and **Add to brand**. Check the platform and account before saving. This links a destination without importing its history.

**Browser extension.** Load the unpacked ReplyDesk extension in Chrome. Under **Connections → Browser extension**, choose **Create pairing code** and paste it into the extension within two minutes. Select public text you can use, right-click, choose **Review selection in ReplyDesk**, check the brand and save to Inbox.

## Find conversations

**Discovery → Listen to public conversations** lets you monitor a public topic or a Bluesky author. Searches are off until you approve the source, term and schedule.

1. For indexed searches, choose **Check SearXNG**. Select a source and enter a public topic. For a specific public creator, select **Bluesky author** and enter the handle.
2. Check the provider and frequency. Local SearXNG sends the displayed query to an external search engine. The author option sends the handle to Bluesky. Keep private details out.
3. Approve the schedule and choose **Save search**. Select **Run now** or wait for the worker. Use **Refresh searches** to see failures and the next check. **Pause** stops future checks.

**Coverage varies.** A CAPTCHA or provider failure can interrupt indexed searches, especially on X, Reddit, LinkedIn, Threads and Bluesky. Review the original link before responding. An empty inbox does not mean there are no conversations on the network.

**Other sources.** Use **Check feeds** for Ask HN and configured feeds. **Import JSON** previews an authorized Scrapier export. Paid searches have separate limits and confirmation. A social account label alone does not provide a live inbox.

**Optional preparation.** Choose **Set draft limit** to let local AI prepare eligible drafts during hourly checks. Zero turns it off. Unknown dates, stale conversations, ambiguous account choices and excluded topics are skipped. Hacker News and Stack Overflow require human writing.

> $replydesk Check listening health for [brand]. Tell me how many searches are active, whether any failed and when the next check is due. Do not start a search.

## Daily review and learning

**Today** brings open work together across brands, including earlier days. Review existing drafts first, then recent goal matches. Use **All brands** or filter by brand and goal. When several brands match a discussion, **Also matched** switches to the other brand's own record. One approval blocks another recognized duplicate.

**Inbox** keeps the full conversation history. Open a conversation to inspect its score, see other conversations with the same author on that platform, write follow-up notes or set a date. **Drafts** holds saved and approved copy.

**Give feedback** when a result needs attention. **Useful** and **Irrelevant** change future ranking. Irrelevant also archives this conversation. **Skip** archives without a negative rating. Use **Too long**, **Too generic**, **Too promotional** or **Wrong voice** to guide future drafts.

**Brand profile → Learning** shows what changed. At least three distinct ratings or qualifying approvals for a topic or platform are needed to change ranking. Newer evidence carries more weight and the overall change is capped at ten points. Repeated writing feedback guides the model. Accepted edits provide examples. Recorded responses and conversions can strengthen ranking.

**Pause learning** stops applying learned preferences while saving new feedback. **Reset learning** starts fresh and preserves history. **Undo reset** restores the last reset. Learning stays separate for each brand.

> $replydesk What has ReplyDesk learned for [brand]? Show the ranking adjustments, feedback counts and writing guidance. Flag any conclusions with little evidence.

## Leads, calendar and results

**Pipeline.** Use **Add lead** in Today for promising conversations. Open the record to track Lead, Contacted, Won or Lost and add notes. A buying signal is a suggestion. ReplyDesk does not contact anyone.

**Calendar.** Choose an original post idea from recent inbox questions or write a brief. Select the day, platform and account, then **Draft post**. A calendar date is a reminder. It does not schedule publication.

**Postiz handoff.** Open approved copy in **Drafts**. If draft export is enabled and a supported channel is mapped, preview the exact text and destination, then confirm in the dashboard. Postiz receives a standalone draft. To reply inside a specific thread, open the original, verify your signed-in account and paste the approved reply yourself.

**Analytics.** Mark copy Published only after verifying it was posted. Record responses, conversions, revenue and costs, or import measured outcomes. Compare brands, platforms, topics, accounts and goals. Missing costs make ROI unavailable. Results depend on the data you supply.

> $replydesk Suggest three original post ideas for [brand] from the weekly plan. Tell me which questions influenced them. Keep them as ideas.

> $replydesk Summarize [brand] results. Separate the last 24 hours from lifetime totals. Show recorded leads, conversions, costs and ROI, and say where data is missing.

## Fix a connection

**The dashboard will not open.** Use the shortcut on the host computer. The default local address is **http://127.0.0.1:8765/**. Reopening the shortcut also signs you in again after a restart. Closing the browser does not stop the running dashboard. Checks only run while the service is running.

**Codex cannot see ReplyDesk.** Open **Connections → AI assistants (MCP) → Test MCP**. Use **Connect Codex** if setup is missing. Open a new local Codex chat, then restart Codex if needed. The test checks the bridge. Your current chat may have loaded an earlier set of tools.

**No results or drafts.** Check the selected brand and filters, saved search status and exclusions. If local AI is unavailable, check Basalt on port 17864 or Ollama on port 11434 on this PC. Choose **Connections → Drafting AI → Refresh models**, then **Test AI**. The provider will only change when you choose it.

**Using ChatGPT on the web.** A local Codex connection applies on this computer. ChatGPT in a browser needs a separate supported remote connection. Keep the local dashboard and workspace key private.
