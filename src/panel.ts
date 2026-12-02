// /drip: everyone's private home panel, and the buttons, menus and forms that replaced the old
// commands (/shop, /wishlist, /preview, /link, /unlink, /help and /recap's settings).
//
//   /drip                     the panel: your account, shop, wishlist and recap settings, with buttons
//   ♥ Wishlist                your wishlist, with a menu to remove entries and a form to add one
//   ▶ Preview a skin          a form: any store skin's card and video, at any level, only for you
//   🛒 My shop                your shop now, in the channel (as /shop was)
//   Link / Unlink             Riot's sign-in link and the paste form (src/commands.ts), or unlinking after a confirm
//   Recaps on/off, trigger    src/recapCommands.ts's actions; the panel redraws with what changed
//   Follow my Riot ID / Stop  for people who aren't linked (HenrikDev)
//   ❓ How it works            the how-to; "Post it for everyone" shares it in the channel
//   Owner: remove someone     a user menu
//
// The menus under every shop post (preview a skin, add it to my wishlist) are answered here too.

import {
  ActionRowBuilder,
  type APIEmbed,
  ButtonBuilder,
  ButtonStyle,
  type Client,
  Events,
  type Interaction,
  LabelBuilder,
  type MessageActionRowComponentBuilder,
  MessageFlags,
  ModalBuilder,
  type ModalSubmitInteraction,
  type RepliableInteraction,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} from "discord.js";
import { type CommandDeps, handleLinkCommand, handleShopCommand, handleUnlinkCommand, liveSnapshot, listText, previewSkin, refusal, shopFor } from "./commands.ts";
import { helpEmbed, type HelpInfo, nextReset } from "./help.ts";
import { track } from "./inflight.ts";
import { log } from "./log.ts";
import { SHOP_PREVIEW_MENU, SHOP_WISH_MENU } from "./notify/discord.ts";
import { renderLegendCard } from "./notify/recapCard.ts";
import { LEGEND_BUTTON } from "./notify/recapMessage.ts";
import type { RecapActions } from "./recapCommands.ts";
import { S } from "./strings.ts";
import type { Roster, RosterEntry, Standing } from "./roster.ts";
import { addEntry, MAX_ENTRIES, removeEntry } from "./wishlist.ts";

export const dripCommand = new SlashCommandBuilder().setName("drip").setDescription("Your daily-drip panel: shop, wishlist, skin previews, match recaps, linking");

const ID = {
  shop: "drip:shop",
  wishlist: "drip:wishlist",
  preview: "drip:preview",
  help: "drip:help",
  legend: LEGEND_BUTTON,
  helpShare: "drip:help:share",
  link: "drip:link",
  unlink: "drip:unlink",
  unlinkYes: "drip:unlink:yes",
  recapOn: "drip:recap:on",
  recapOff: "drip:recap:off",
  trigger: "drip:recap:trigger",
  follow: "drip:recap:follow",
  leave: "drip:recap:leave",
  list: "drip:recap:list",
  remove: "drip:remove",
  wlRemove: "drip:wl:remove",
  wlAdd: "drip:wl:add",
  wlClear: "drip:wl:clear",
  wlModal: "drip:wl:modal",
  pvModal: "drip:pv:modal",
  followModal: "drip:follow:modal",
} as const;

export const PANEL_IDS = ID;

export interface PanelDeps {
  /** The shop, wishlist and linking side (the old /shop, /wishlist, /link, /unlink). */
  commands: CommandDeps;
  /** Recap settings; null while recaps are off on this bot. */
  recap: RecapActions | null;
  roster: () => Roster;
  standing: (userId: string) => Standing;
  riotNameOf: (userId: string) => string | null;
  /** Following a Riot ID (HenrikDev) is set up. */
  canFollow: boolean;
  help: () => HelpInfo;
  /** Posts in the channel, pinging nobody (the shared how-to). */
  announce: (content: string, embeds: APIEmbed[]) => Promise<void>;
  now?: () => number;
}

/** Everything the panel shows for one person. Pure data, for panelMessage. */
export interface PanelView {
  isOwner: boolean;
  linking: boolean;
  recaps: boolean;
  canFollow: boolean;
  account: { kind: Standing["kind"]; riotName: string | null };
  /** Their roster entry, if any. */
  recap: Pick<RosterEntry, "tier" | "enabled" | "trigger" | "riotName"> | null;
  /** Wishlist size; null without a shop of their own. */
  wishlist: number | null;
  shopChannelId: string;
  recapChannelId: string;
  now: number;
  /** A line about what just changed. */
  notice?: string;
}

type Row = ActionRowBuilder<MessageActionRowComponentBuilder>;
const row = (...components: MessageActionRowComponentBuilder[]): Row => new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(...components);
const button = (id: string, label: string, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

/** The panel: who you are to the bot, and a button for everything you can do. */
export function panelMessage(v: PanelView): { content: string; embeds: APIEmbed[]; components: Row[]; flags: number; allowedMentions: { parse: [] } } {
  const hasShop = v.account.kind !== "none";
  const fields: NonNullable<APIEmbed["fields"]> = [];
  fields.push({
    name: "Riot account",
    value:
      v.account.kind === "owner"
        ? `**${v.account.riotName ?? "Linked"}** · the bot's owner`
        : v.account.kind === "member"
          ? `**${v.account.riotName ?? "Linked"}** · linked`
          : v.linking
            ? "Not linked. **Link Riot account** to get your own daily shop and wishlist."
            : "Not linked (linking isn't set up on this bot).",
    inline: false,
  });
  if (hasShop) {
    fields.push({ name: "Daily shop", value: `Posted in <#${v.shopChannelId}> right after the reset (${nextReset(v.now)} your time), pinging you.`, inline: true });
    fields.push({ name: "Wishlist", value: `${v.wishlist ?? 0} of ${MAX_ENTRIES} · hits come by DM`, inline: true });
  }
  if (v.recaps) {
    const r = v.recap;
    fields.push({
      name: "Match recaps",
      value: !r
        ? hasShop
          ? `Off. Turn them on for a recap card in <#${v.recapChannelId}> after each of your matches.`
          : v.canFollow
            ? `Not following. Follow your Riot ID for a recap card in <#${v.recapChannelId}> after each match.`
            : "Link your Riot account to get recaps."
        : `${r.enabled ? "**On**" : "**Off**"}${r.tier === "followed" ? ` · following **${r.riotName ?? "your Riot ID"}**` : ""} · ${r.trigger === "poll" ? "checks every 20 min" : "checks while Discord shows you playing"}`,
      inline: false,
    });
  }
  const embed: APIEmbed = {
    title: "daily-drip",
    color: 0xcba6f7,
    description: [v.notice ? `✓ ${v.notice}` : null, "Your shop, wishlist and recaps. Everything here is only visible to you."].filter(Boolean).join("\n\n"),
    fields,
    footer: { text: "/recap a match · /blame and /praise a teammate" },
  };

  const rows: Row[] = [
    row(
      button(ID.shop, "🛒 My shop", ButtonStyle.Primary, !hasShop),
      button(ID.wishlist, "♥ Wishlist", ButtonStyle.Secondary, !hasShop),
      button(ID.preview, "▶ Preview a skin"),
      button(ID.help, "❓ How it works"),
      button(ID.legend, S().legend),
    ),
  ];
  const account: MessageActionRowComponentBuilder[] = [];
  if (v.linking && v.account.kind === "none") account.push(button(ID.link, "🔗 Link Riot account", ButtonStyle.Success));
  if (v.recaps) {
    const r = v.recap;
    if (hasShop) account.push(r?.enabled ? button(ID.recapOff, "Recaps: on", ButtonStyle.Success) : button(ID.recapOn, "Recaps: off"));
    else if (v.canFollow) account.push(r ? button(ID.leave, "Stop following", ButtonStyle.Danger) : button(ID.follow, "Follow my Riot ID"));
    if (r) account.push(button(ID.trigger, r.trigger === "poll" ? "Trigger: every 20 min" : "Trigger: while playing"));
    account.push(button(ID.list, "👥 Who gets recaps"));
  }
  if (v.linking && v.account.kind === "member") account.push(button(ID.unlink, "Unlink", ButtonStyle.Danger));
  if (account.length) rows.push(row(...account.slice(0, 5)));
  if (v.isOwner && v.recaps) rows.push(row(new UserSelectMenuBuilder().setCustomId(ID.remove).setPlaceholder("Owner: remove someone's recaps…")));
  return { content: "", embeds: [embed], components: rows, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
}

/** Your wishlist: the list, a menu to remove entries, and buttons to add one or clear it. */
export function wishlistView(entries: string[], offers: Parameters<typeof listText>[1], notice?: string): { content: string; components: Row[]; flags: number; allowedMentions: { parse: [] } } {
  const rows: Row[] = [];
  if (entries.length) {
    rows.push(
      row(
        new StringSelectMenuBuilder()
          .setCustomId(ID.wlRemove)
          .setPlaceholder("Remove entries…")
          .setMinValues(1)
          .setMaxValues(Math.min(entries.length, 25))
          .addOptions(entries.slice(0, 25).map((e) => ({ label: e.slice(0, 100), value: e.slice(0, 100) }))),
      ),
    );
  }
  rows.push(row(button(ID.wlAdd, "➕ Add a skin", ButtonStyle.Primary, entries.length >= MAX_ENTRIES), button(ID.wlClear, "Clear", ButtonStyle.Danger, entries.length === 0)));
  return { content: [notice ? `✓ ${notice}` : null, listText(entries, offers)].filter(Boolean).join("\n\n"), components: rows, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
}

function textModal(id: string, title: string, fields: { id: string; label: string; description: string; placeholder: string; required: boolean; max: number }[]): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(id)
    .setTitle(title)
    .addLabelComponents(
      ...fields.map((f) =>
        new LabelBuilder()
          .setLabel(f.label)
          .setDescription(f.description)
          .setTextInputComponent(new TextInputBuilder().setCustomId(f.id).setStyle(TextInputStyle.Short).setRequired(f.required).setMaxLength(f.max).setPlaceholder(f.placeholder)),
      ),
    );
}

/** A wishlist entry from what was typed: a store skin's exact name, or part of a name for every skin with it. */
export function wishlistEntry(typed: string, skins: { name: string }[]): { entry: string; matches: number } {
  const text = typed.trim();
  const exact = skins.find((s) => s.name.toLowerCase() === text.toLowerCase());
  if (exact) return { entry: exact.name, matches: 1 };
  return { entry: text, matches: skins.filter((s) => s.name.toLowerCase().includes(text.toLowerCase())).length };
}

export function createPanel(deps: PanelDeps) {
  const now = () => deps.now?.() ?? Date.now();

  function view(userId: string, notice?: string): PanelView {
    const standing = deps.standing(userId);
    const shop = shopFor(userId, deps.commands);
    const entry = deps.recap ? (deps.roster()[userId] ?? null) : null;
    const info = deps.help();
    return {
      isOwner: userId === deps.commands.ownerId,
      linking: Boolean(deps.commands.members),
      recaps: Boolean(deps.recap),
      canFollow: deps.canFollow,
      account: { kind: standing.kind, riotName: deps.riotNameOf(userId) },
      recap: entry ? { tier: entry.tier, enabled: entry.enabled, trigger: entry.trigger, riotName: entry.riotName } : null,
      wishlist: shop ? shop.getWishlist().length : null,
      shopChannelId: info.shopChannelId,
      recapChannelId: info.recapChannelId,
      now: now(),
      notice,
    };
  }

  function myWishlist(userId: string, notice?: string) {
    const shop = shopFor(userId, deps.commands);
    if (!shop) return null;
    return wishlistView(shop.getWishlist(), liveSnapshot(shop, deps.commands)?.offers ?? [], notice);
  }

  /** Redraw the panel the button was on, with a line about what changed. */
  async function redraw(i: Interaction & { update: (o: object) => Promise<unknown> }, notice: string): Promise<void> {
    const { flags: _flags, ...message } = panelMessage(view(i.user.id, notice));
    await i.update(message);
  }

  async function onInteraction(i: Interaction): Promise<void> {
    if (i.isChatInputCommand() && i.commandName === "drip") {
      await i.reply(panelMessage(view(i.user.id)));
      return;
    }

    if (i.isButton() && i.customId.startsWith("drip:")) {
      const userId = i.user.id;
      switch (i.customId) {
        case ID.shop:
          await handleShopCommand(i, deps.commands);
          return;
        case ID.wishlist: {
          const v = myWishlist(userId);
          await i.reply(v ?? { content: refusal(deps.commands), flags: MessageFlags.Ephemeral });
          return;
        }
        case ID.preview:
          await i.showModal(
            textModal(ID.pvModal, "Preview a skin", [
              { id: "skin", label: "Skin", description: "Its name, or part of it: Reaver Vandal, Prime Classic…", placeholder: "Reaver Vandal", required: true, max: 100 },
              { id: "level", label: "Upgrade level (optional)", description: "Empty for fully upgraded; 1 is the base skin", placeholder: "4", required: false, max: 2 },
            ]),
          );
          return;
        case ID.help:
          await i.reply({ embeds: [helpEmbed(deps.help(), { isOwner: userId === deps.commands.ownerId, shared: false, now: now() })], components: [row(button(ID.helpShare, "📣 Post it for everyone"))], flags: MessageFlags.Ephemeral });
          return;
        case ID.legend: {
          // The legend card: how to read the recap, blame and praise cards. Only for the person who asked.
          await i.deferReply({ flags: MessageFlags.Ephemeral });
          const png = await renderLegendCard().catch(() => null);
          await i.editReply(
            png
              ? { embeds: [{ color: 0xcba6f7, image: { url: "attachment://legend.png" } }], files: [{ attachment: Buffer.from(png), name: "legend.png" }] }
              : { content: "Couldn't draw the legend right now; try again in a moment." },
          );
          return;
        }
        case ID.helpShare:
          await deps.announce("", [helpEmbed(deps.help(), { isOwner: false, shared: true, now: now() })]);
          await i.update({ content: "Posted in the channel.", embeds: [], components: [] });
          return;
        case ID.link:
          await handleLinkCommand(i, deps.commands);
          return;
        case ID.unlink:
          await i.reply({
            content: "**Unlink your Riot account?** The bot deletes your sign-in token, your shop and your wishlist, and stops your recaps.",
            components: [row(button(ID.unlinkYes, "Yes, unlink", ButtonStyle.Danger))],
            flags: MessageFlags.Ephemeral,
          });
          return;
        case ID.unlinkYes:
          await handleUnlinkCommand(i, deps.commands);
          return;
        case ID.follow:
          await i.showModal(textModal(ID.followModal, "Follow your Riot ID", [{ id: "riot_id", label: "Your Riot ID", description: "Name#TAG, as in the game", placeholder: "Name#TAG", required: true, max: 40 }]));
          return;
        case ID.wlAdd:
          await i.showModal(
            textModal(ID.wlModal, "Add to your wishlist", [
              { id: "skin", label: "Skin, or part of a name", description: "A full name for one skin; part of one (Reaver) for every skin with it", placeholder: "Reaver Vandal", required: true, max: 60 },
            ]),
          );
          return;
        case ID.wlClear: {
          const shop = shopFor(userId, deps.commands);
          if (!shop) return void (await i.reply({ content: refusal(deps.commands), flags: MessageFlags.Ephemeral }));
          const n = shop.getWishlist().length;
          await shop.setWishlist([]);
          const { flags: _f, ...v } = wishlistView([], [], `Cleared ${n} ${n === 1 ? "entry" : "entries"}.`);
          await i.update(v);
          return;
        }
      }
      if (!deps.recap) return void (await i.reply({ content: "Match recaps aren't on for this bot.", flags: MessageFlags.Ephemeral }));
      const recap = deps.recap;
      switch (i.customId) {
        case ID.recapOn:
          await redraw(i, await recap.on(userId));
          return;
        case ID.recapOff:
          await redraw(i, await recap.off(userId));
          return;
        case ID.leave:
          await redraw(i, await recap.leave(userId));
          return;
        case ID.trigger: {
          const current = deps.roster()[userId]?.trigger ?? "presence";
          await redraw(i, await recap.trigger(userId, current === "poll" ? "presence" : "poll"));
          return;
        }
        case ID.list:
          await i.reply({ content: recap.list(), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
          return;
      }
      return;
    }

    if (i.isUserSelectMenu() && i.customId === ID.remove && deps.recap) {
      const target = i.values[0];
      await redraw(i, target ? await deps.recap.remove(i.user.id, target) : "Pick someone.");
      return;
    }

    if (i.isStringSelectMenu()) {
      if (i.customId === ID.wlRemove) {
        const shop = shopFor(i.user.id, deps.commands);
        if (!shop) return void (await i.reply({ content: refusal(deps.commands), flags: MessageFlags.Ephemeral }));
        let entries = shop.getWishlist();
        for (const value of i.values) {
          const change = removeEntry(entries, value);
          if (change.ok) entries = change.entries;
        }
        await shop.setWishlist(entries);
        const { flags: _f, ...v } = wishlistView(entries, liveSnapshot(shop, deps.commands)?.offers ?? [], `Removed ${i.values.length} ${i.values.length === 1 ? "entry" : "entries"}.`);
        await i.update(v);
        return;
      }
      // The menus under a shop post.
      if (i.customId === SHOP_PREVIEW_MENU) {
        await previewSkin(i, deps.commands, i.values[0] ?? "", null);
        return;
      }
      if (i.customId === SHOP_WISH_MENU) {
        const shop = shopFor(i.user.id, deps.commands);
        if (!shop) return void (await i.reply({ content: refusal(deps.commands), flags: MessageFlags.Ephemeral }));
        const name = i.values[0] ?? "";
        const change = addEntry(shop.getWishlist(), name);
        if (change.ok) await shop.setWishlist(change.entries);
        await i.reply({ content: change.ok ? `♥ Added **${change.entry}** to your wishlist: you'll get a DM when it's in your shop.` : change.reason, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        return;
      }
      return;
    }

    if (i.isModalSubmit()) await onModal(i);
  }

  async function onModal(i: ModalSubmitInteraction): Promise<void> {
    if (i.customId === ID.pvModal) {
      const levelText = i.fields.getTextInputValue("level").trim();
      const level = levelText ? Number(levelText) : null;
      await previewSkin(i as unknown as RepliableInteraction & Parameters<typeof previewSkin>[0], deps.commands, i.fields.getTextInputValue("skin"), Number.isInteger(level) ? level : null);
      return;
    }
    if (i.customId === ID.followModal) {
      if (!deps.recap) return void (await i.reply({ content: "Match recaps aren't on for this bot.", flags: MessageFlags.Ephemeral }));
      await deps.recap.startFollow(i, i.fields.getTextInputValue("riot_id"));
      return;
    }
    if (i.customId === ID.wlModal) {
      const shop = shopFor(i.user.id, deps.commands);
      if (!shop) return void (await i.reply({ content: refusal(deps.commands), flags: MessageFlags.Ephemeral }));
      const { entry, matches } = wishlistEntry(i.fields.getTextInputValue("skin"), deps.commands.storeSkins());
      const change = addEntry(shop.getWishlist(), entry);
      if (change.ok) await shop.setWishlist(change.entries);
      const notice = change.ok ? `Added **${change.entry}**${matches > 1 ? ` (matches ${matches} skins)` : matches === 0 ? " (no store skin has that name yet; it'll match if one appears)" : ""}.` : change.reason;
      const v = wishlistView(shop.getWishlist(), liveSnapshot(shop, deps.commands)?.offers ?? [], notice);
      if (i.isFromMessage()) {
        const { flags: _f, ...rest } = v;
        await i.update(rest);
      } else await i.reply(v);
    }
  }

  return { onInteraction, view };
}

export function listenForPanel(client: Client, deps: PanelDeps): void {
  const panel = createPanel(deps);
  // Tracked, so a shutdown waits for commands still being answered (src/inflight.ts).
  client.on(Events.InteractionCreate, (interaction) =>
    void track(async () => {
      try {
        await panel.onInteraction(interaction);
      } catch (err) {
        // Error messages only: never the interaction, which can hold a pasted sign-in address.
        log.error("panel interaction failed", { error: err });
      }
    }),
  );
}
