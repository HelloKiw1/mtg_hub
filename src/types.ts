export interface CardFace {
  name: string
  printed_name?: string
  mana_cost?: string
  type_line?: string
  printed_type_line?: string
  oracle_text?: string
  printed_text?: string
  flavor_text?: string
  power?: string
  toughness?: string
  loyalty?: string
  image_uris?: { normal?: string; large?: string; art_crop?: string }
}

export interface MagicCard extends CardFace {
  match?: 'exact' | 'approximate' | 'clue' | 'visual'
  visualSimilarity?: number
  id: string
  oracle_id?: string
  lang: string
  set: string
  set_name: string
  collector_number: string
  rarity: string
  artist?: string
  scryfall_uri: string
  card_faces?: CardFace[]
  legalities?: Record<string, string>
  color_identity?: string[]
}
