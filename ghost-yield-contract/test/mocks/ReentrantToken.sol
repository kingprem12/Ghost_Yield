// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "openzeppelin-contracts/contracts/token/ERC20/ERC20.sol";

interface IVaultLike {
    function withdraw(uint256 amount) external;
}

/// @dev When armed, re-enters the vault from inside a token transfer (like an ERC777 hook would).
contract ReentrantToken is ERC20 {
    IVaultLike public target;
    bool public armed;

    constructor() ERC20("Reentrant", "RE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function arm(IVaultLike target_) external {
        target = target_;
        armed = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (armed && from == address(target)) {
            armed = false;
            target.withdraw(1);
        }
    }
}
