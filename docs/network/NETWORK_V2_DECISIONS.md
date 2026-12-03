# The Network v2 - Locked Decisions (build spec)

Decided by Adam Nov 30 - Dec 3, 2026. Source of truth for the inside-the-portal Network rebuild. Public hub pages launch first (independent); this build follows. Clickable mockup (phone + desktop) before any code. Where this doc and older docs disagree, this doc wins.

## What it is
The Network is the inside-the-portal view of 704's business community: business members as people AND their businesses, organized by hub. A person is in a hub because their business is, or because a super admin placed them there. People connect to businesses many-to-many (CAF has three people; Adam and Timi are on three businesses each).

## Core rules
- Every business member always has a company listing. No exceptions. A person's card shows only businesses that have a listing in The Network.
- Social members do NOT appear in The Network. They stay in the old member directory (business-member-only view). Reason: push business members to meet socials at events, not treat the directory as a leads list.
- The old member directory stays for now. Merge or rework it during the member portal rebuild (tracker).
- Never use the word "exclusive" anywhere inside The Network.
- Win Log is dead. My Leads is alive (routed intros marked won / lost / no reply).
- Hub set: Nest, Foundry, Experience, Reset. Enterprise, Hall, Lab stay hidden.

## Who sees what
- Public (hub pages, logged out): business cards and listing pages, intro form. Team row on listing pages shows faces only, no contact.
- Social member: The Network by hub. Businesses tab in full. People tab: headshot, name, title, business logos, ask-me-about line, bio, social links, Founding Member badge, intro button (routed). No direct email or phone.
- Business member: everything socials see plus direct email, their own My Leads and My Listing, the member directory (socials included). Asks & Offers and Office Hours are NOT in this build (scoped separately later).
- Partner / listing-only tier (paid spotlight, sponsor, vendor, venue): same Network view as social, plus their own listing management and My Leads. No events, no directory.
- Helper admin: whatever their own membership tier gives them. Admin tools stay Tasks-only.
- Super admin: everything, plus edit any profile or listing, attach people to businesses, place people in hubs, see every My Leads.

## People and businesses
- Attaching a person to a business: super admins only. A business owner can request it (admin queue); nothing shows until approved.
- Placing a person in an extra hub ("the switch"): super admins only, any person, from the member record in Admin > Members > Hubs section. Hubs covered by the person's businesses are ticked and greyed; extra hubs can be ticked by hand with a one-line reason. Day one: Adam, Timi, Gabbi in all four.
- Titles: free text, 40 characters.
- Profile completeness: a new business member appears immediately after approval; a checklist nudges them to add headshot, title, bio. That checklist is also the self-serve listing form (tracker).

## Intro routing and the pledge
- Person-level intro (tap a person) goes to that person's own email. That person owns the 2-business-day reply.
- Business-level intro (public hub page or business card) goes to the business's intro inbox. The listing owner owns the reply.
- Each person's My Leads shows their own intros; the business owner sees the whole team's.
- Intros from inside The Network count the same as public intros for the pledge and the vetting score.
- STOP: the 2-day reply pledge and the vetting score are NOT to be implemented until Adam reviews the explainer below and confirms.

### Pledge and vetting score explainer (to confirm before build)
What the hub pages scope locked in October:
- Anyone who requests an intro (stranger on a hub page, or a member inside The Network) creates a routed intro in My Leads.
- The listed business (or person, per the routing above) pledges to reply within 2 business days.
- We record the time to first reply. A reply is logged when the business marks the lead (won / lost / contacted) or replies through the portal.
- Repeat laggards take a hit to their vetting score (the 0-50 review score already on the listing; pass is 40 and above). Businesses under 40 are flagged for review.
Still undecided, for Adam: how many misses before a flag, how big the score hit is, when a seat or listing becomes at risk, whether 704 messages the requester when a business is slow, and whether the pledge is shown to the public ("replies within 2 business days") or kept as an internal standard.

## Cards and pages
- Person card (hub grid): headshot, name, title, business logo(s), one ask-me-about line, Founding Member badge (everyone on the founding wave), intro button. Hub Leader badge only once a Hub Leader exists. No neighborhood. No seat or "exclusive" tag.
- Person page: headshot, name, title, bio (1,000 characters), businesses as cards, intro button, social links, spotlight video slot hidden until a video exists. Office Hours and Asks & Offers: not here until scoped.
- Business page: existing listing content plus a Team row of faces, names, titles. Owner sets the order. No "Primary contact" tag.
- Sorting in a hub: founders first, then random each visit.
- Tabs: "People" and "Businesses".
- Layout: phone first. Hub tabs across the top (All, Nest, Foundry, Experience, Reset), All is the default. People/Businesses toggle. People = vertical scroll of face cards. Businesses = existing card grid. Desktop = same in a wider grid.

## Day-one data
- Adam, Timi, Gabbi: personal profiles with headshots, placed in all four hubs.
- 704 Collective: no public hub listing; shows as a business on Adam, Timi, and Gabbi.
- CLTBucketlist: listing on all four hubs (category "Charlotte city guide"), leads to Adam; shows on Adam and Timi.
- CLT Food Truck Events: listing on Experience ("Food truck events"), leads to Adam; shows on Adam and Timi.
- Palm & Psalms Coffee: listing on Experience (category TBD: coffee shop vs coffee roaster), leads to Gabbi; shows on Gabbi.
- Barmetrix: two listings (Foundry "Inventory optimization", Experience "Bar & restaurant inventory"), logo as tile until Jon's headshot arrives.
- CAF: one listing, three people (Karim, Davis, Brandon). Owner, intro email, short vs long name, square logo tile still to confirm.

## Sequencing
1. Finish hub launch content (CLTBucketlist, CLTFE, Palm & Psalms blocks; CAF answers; Davis and Jon headshots). Seed categories + listings via tripwired SQL. Flip HUB_PAGES_LIVE. Desktop + mobile pass. Re-submit sitemap.
2. Network v2 clickable mockup (phone + desktop) for approval.
3. Build on develop in waves, Cursor built-in browser tests, Adam real-phone pass, ship.
4. Then: pledge/vetting confirm, Office Hours and Asks & Offers scoping, member portal rebuild.

## Tracker additions from this session
- Member portal rebuild: distinct views per member type; eventually business members can view social members and socials get a new view. Separate from Network v2.
- Self-serve listing form for newly approved business members, with example text per field (= the completeness checklist).
- Office Hours booking: scope, then decide build/when.
- Asks & Offers board: scope, then decide build/when.
- 2-day pledge + vetting score: explainer review with Adam before any build.
- Move uploadable images (avatars, blog, event photos) to Cloudflare, later.
- 704-branded expiring-card email via Resend, later.
- Apple pass certificate expiry date still needed from Adam.

## Open for hub launch (Adam to send)
- CLTBucketlist, CLTFE, Palm & Psalms: hook, description, website, Instagram, intro email, logo, banner.
- CAF: owner (Karim or Brandon), intro email, company name on page, square logo for the tile.
- Headshots: Davis, Jon.
- Apple Developer: Pass Type ID certificate expiry date.
