// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "openzeppelin-contracts/contracts/token/ERC20/ERC20.sol";

/// @title MockUSDC
/// @notice Test-only stablecoin used by the Ghost Yield demo. **Anyone can mint**: it works like a
///         faucet and has no value. It uses 18 decimals (real USDC uses 6).
contract MockUSDC is ERC20 {
    constructor() ERC20("Mock USDC", "mUSDC") {}

    /// @notice Mint `amount` test tokens to `to`. Intentionally permissionless (faucet).
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
