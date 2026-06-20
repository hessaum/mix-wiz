//! Card, rank, and suit model.
//!
//! A [`Card`] is a compact `u8` in `0..52`. The encoding is
//! `index = rank_index * 4 + suit`, where `rank_index` runs `0..13`
//! mapping deuce..ace, and `suit` runs `0..4`.
//!
//! In Deuce-to-Seven the ace is **always high**, so its rank value is `14`
//! (the worst single card). There is no low-ace straight.

use std::fmt;

/// Numeric rank values. The ace is high (`14`).
pub const TWO: u8 = 2;
pub const ACE: u8 = 14;

/// Number of ranks (deuce..ace) and suits in a standard deck.
pub const NUM_RANKS: usize = 13;
pub const NUM_SUITS: usize = 4;
pub const DECK_SIZE: usize = 52;

/// A single playing card, encoded as `rank_index * 4 + suit`.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Card(u8);

impl Card {
    /// Build a card from its raw `0..52` index.
    ///
    /// # Panics
    /// Panics if `index >= 52`.
    #[inline]
    pub fn from_index(index: u8) -> Card {
        assert!((index as usize) < DECK_SIZE, "card index out of range: {index}");
        Card(index)
    }

    /// Build a card from a rank value (`2..=14`) and suit (`0..=3`).
    ///
    /// # Panics
    /// Panics if `rank` is not in `2..=14` or `suit` is not in `0..=3`.
    #[inline]
    pub fn new(rank: u8, suit: u8) -> Card {
        assert!((TWO..=ACE).contains(&rank), "rank out of range: {rank}");
        assert!((suit as usize) < NUM_SUITS, "suit out of range: {suit}");
        Card((rank - TWO) * 4 + suit)
    }

    /// Raw `0..52` index.
    #[inline]
    pub fn index(self) -> u8 {
        self.0
    }

    /// Rank value in `2..=14` (ace high).
    #[inline]
    pub fn rank(self) -> u8 {
        self.0 / 4 + TWO
    }

    /// Suit in `0..=3`.
    #[inline]
    pub fn suit(self) -> u8 {
        self.0 % 4
    }

    /// Iterate over the full 52-card deck.
    pub fn deck() -> impl Iterator<Item = Card> {
        (0..DECK_SIZE as u8).map(Card)
    }

    /// Parse a two-character card string such as `"7h"`, `"Td"`, `"As"`.
    ///
    /// Rank chars: `2-9`, `T`, `J`, `Q`, `K`, `A` (case-insensitive).
    /// Suit chars: `c`, `d`, `h`, `s` (case-insensitive).
    pub fn parse(s: &str) -> Result<Card, String> {
        let s = s.trim();
        let mut chars = s.chars();
        let r = chars.next().ok_or_else(|| format!("empty card string"))?;
        let su = chars.next().ok_or_else(|| format!("card '{s}' missing suit"))?;
        if chars.next().is_some() {
            return Err(format!("card '{s}' has trailing characters"));
        }
        let rank = match r.to_ascii_uppercase() {
            '2' => 2,
            '3' => 3,
            '4' => 4,
            '5' => 5,
            '6' => 6,
            '7' => 7,
            '8' => 8,
            '9' => 9,
            'T' => 10,
            'J' => 11,
            'Q' => 12,
            'K' => 13,
            'A' => 14,
            other => return Err(format!("bad rank char '{other}' in '{s}'")),
        };
        let suit = match su.to_ascii_lowercase() {
            'c' => 0,
            'd' => 1,
            'h' => 2,
            's' => 3,
            other => return Err(format!("bad suit char '{other}' in '{s}'")),
        };
        Ok(Card::new(rank, suit))
    }
}

/// One-char label for a rank value (`2..=14`).
pub fn rank_char(rank: u8) -> char {
    match rank {
        2..=9 => (b'0' + rank) as char,
        10 => 'T',
        11 => 'J',
        12 => 'Q',
        13 => 'K',
        14 => 'A',
        _ => '?',
    }
}

/// One-char label for a suit (`0..=3`).
pub fn suit_char(suit: u8) -> char {
    match suit {
        0 => 'c',
        1 => 'd',
        2 => 'h',
        3 => 's',
        _ => '?',
    }
}

impl fmt::Display for Card {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}{}", rank_char(self.rank()), suit_char(self.suit()))
    }
}

impl fmt::Debug for Card {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{self}")
    }
}

/// Parse a space-separated list of cards, e.g. `"2s 3d 4c 5h 7s"`.
pub fn parse_cards(s: &str) -> Result<Vec<Card>, String> {
    s.split_whitespace().map(Card::parse).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn index_roundtrip() {
        for i in 0..DECK_SIZE as u8 {
            let c = Card::from_index(i);
            assert_eq!(c.index(), i);
            let c2 = Card::new(c.rank(), c.suit());
            assert_eq!(c, c2);
        }
    }

    #[test]
    fn deck_is_52_unique() {
        let deck: Vec<Card> = Card::deck().collect();
        assert_eq!(deck.len(), 52);
        let mut seen = [false; 52];
        for c in deck {
            assert!(!seen[c.index() as usize]);
            seen[c.index() as usize] = true;
        }
        assert!(seen.iter().all(|&b| b));
    }

    #[test]
    fn rank_suit_extraction() {
        assert_eq!(Card::new(2, 0).rank(), 2);
        assert_eq!(Card::new(14, 3).rank(), 14);
        assert_eq!(Card::new(7, 2).suit(), 2);
    }

    #[test]
    fn parse_and_display() {
        let cases = ["2c", "Td", "Ah", "7s", "9c", "Kd"];
        for c in cases {
            let card = Card::parse(c).unwrap();
            assert_eq!(card.to_string(), c);
        }
        assert_eq!(Card::parse("ah").unwrap(), Card::new(14, 2));
        assert_eq!(Card::parse("tS").unwrap(), Card::new(10, 3));
    }

    #[test]
    fn parse_errors() {
        assert!(Card::parse("").is_err());
        assert!(Card::parse("X2").is_err());
        assert!(Card::parse("2x").is_err());
        assert!(Card::parse("2cc").is_err());
        assert!(Card::parse("2").is_err());
    }

    #[test]
    fn parse_cards_list() {
        let cards = parse_cards("2s 3d 4c 5h 7s").unwrap();
        assert_eq!(cards.len(), 5);
        assert_eq!(cards[0], Card::new(2, 3));
        assert_eq!(cards[4], Card::new(7, 3));
    }
}
