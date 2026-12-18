//! Lista Lending (Moolah) en BNB Smart Chain, en solo lectura: el interruptor de mercado de
//! las acciones tokenizadas (bStocks), sus precios y la salud de una posicion.
//!
//! No contiene claves ni codigo de firma: recibe un proveedor ya construido y solo hace
//! `eth_call` y `eth_getLogs`.

pub mod bindings;
pub mod cadena;
pub mod defensa;
pub mod horario;
pub mod lectura;
pub mod mercados;
pub mod registro;
pub mod vigia;
