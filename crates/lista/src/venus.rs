//! Who borrows USDC on Venus, the lending market of BNB Chain's own coins. The agent reads the loans it defends there
//! together with some of these, as it does on Lista, so the node it asks can't tell which one it stands behind.
//!
//! Only the events of one contract are read, from two days back the first time. Whoever borrows shows up here by
//! themselves, a loan with Shield behind it like any other.

use alloy::primitives::{address, Address};
use alloy::rpc::types::{Filter, Log};
use alloy::sol;
use alloy::sol_types::SolEvent;

sol! {
    /// Venus's vToken: nothing in it is indexed.
    event Borrow(address borrower, uint256 borrowAmount, uint256 accountBorrows, uint256 totalBorrows);
}

/// The market where USDC is borrowed (Core Pool).
pub const VUSDC: Address = address!("ecA88125a5ADbe82614ffC12D0DB554E2e2867C8");
/// How far back the first run goes: about two days of blocks.
pub const ATRAS: u64 = 400_000;
/// How many are kept, the last ones to borrow.
pub const CUANTOS: usize = 300;

pub fn filtro() -> Filter {
    Filter::new().address(VUSDC).event_signature(Borrow::SIGNATURE_HASH)
}

/// Who borrowed, and in which block.
pub fn prestatario(l: &Log) -> Option<(Address, u64)> {
    if l.address() != VUSDC || *l.topic0()? != Borrow::SIGNATURE_HASH {
        return None;
    }
    Some((l.log_decode::<Borrow>().ok()?.inner.data.borrower, l.block_number?))
}

/// The list with what has just been read: each account once, the last to borrow first.
pub fn juntar(antes: Vec<(Address, u64)>, nuevos: impl IntoIterator<Item = (Address, u64)>) -> Vec<(Address, u64)> {
    let mut l: Vec<(Address, u64)> = antes.into_iter().chain(nuevos).collect();
    l.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let mut vistos = std::collections::HashSet::new();
    l.retain(|(a, _)| vistos.insert(*a));
    l.truncate(CUANTOS);
    l
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloy::primitives::{LogData, U256};

    fn log(quien: Address, bloque: u64) -> Log {
        let e = Borrow { borrower: quien, borrowAmount: U256::from(5u64), accountBorrows: U256::from(7u64), totalBorrows: U256::from(9u64) };
        Log { inner: alloy::primitives::Log { address: VUSDC, data: LogData::from(&e) }, block_number: Some(bloque), ..Default::default() }
    }

    #[test]
    fn the_last_to_borrow_come_first_and_each_one_once() {
        let (a, b, c) = (Address::repeat_byte(1), Address::repeat_byte(2), Address::repeat_byte(3));
        let l = juntar(vec![(a, 10), (b, 8)], [log(b, 12), log(c, 11)].iter().filter_map(prestatario));
        assert_eq!(l, vec![(b, 12), (c, 11), (a, 10)]);
        let muchos = juntar(l, (0..CUANTOS as u64 + 50).map(|i| (Address::from_word(U256::from(1000 + i).into()), 20 + i)));
        assert_eq!(muchos.len(), CUANTOS);
        assert!(!muchos.iter().any(|(x, _)| *x == a), "the oldest give their place");
    }

    #[test]
    fn an_event_of_another_contract_is_nobodys_loan_here() {
        let mut l = log(Address::repeat_byte(1), 3);
        assert_eq!(prestatario(&l), Some((Address::repeat_byte(1), 3)));
        l.inner.address = Address::repeat_byte(9);
        assert_eq!(prestatario(&l), None);
        // the topic that BNB Chain shows for that event
        assert_eq!(Borrow::SIGNATURE_HASH.to_string(), "0x13ed6866d4e1ee6da46f845c46d7e54120883d75c5ea9a2dacc1c4ca8984ab80");
    }
}
