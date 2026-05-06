// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "openzeppelin-contracts/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "openzeppelin-contracts/contracts/utils/ReentrancyGuard.sol";

contract GhostYieldVault is ReentrancyGuard {
    IERC20 public immutable asset;

    // rewardRate is denominator-based: 1e18 == 100% of balance per second.
    uint256 public rewardRate;

    mapping(address => uint256) public stakedBalance;
    mapping(address => uint256) public lastUpdate;

    error ZeroAmount();
    error ZeroAddress();
    error InsufficientBalance();
    error TransferFailed();

    event Deposited(address indexed user, uint256 amount, uint256 newBalance);
    event Withdrawn(address indexed user, uint256 amount, uint256 remainingBalance);
    event Compounded(address indexed user, uint256 reward, uint256 newBalance);

    constructor(address asset_, uint256 rewardRate_) {
        if (asset_ == address(0)) revert ZeroAddress();
        asset = IERC20(asset_);
        rewardRate = rewardRate_;
    }

    function deposit(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();

        _compound(msg.sender);
        stakedBalance[msg.sender] += amount;
        lastUpdate[msg.sender] = block.timestamp;

        bool success = asset.transferFrom(msg.sender, address(this), amount);
        if (!success) revert TransferFailed();

        emit Deposited(msg.sender, amount, stakedBalance[msg.sender]);
    }

    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();

        _compound(msg.sender);

        uint256 balance = stakedBalance[msg.sender];
        if (amount > balance) revert InsufficientBalance();

        stakedBalance[msg.sender] = balance - amount;
        lastUpdate[msg.sender] = block.timestamp;

        bool success = asset.transfer(msg.sender, amount);
        if (!success) revert TransferFailed();

        emit Withdrawn(msg.sender, amount, stakedBalance[msg.sender]);
    }

    function compound(address user) external nonReentrant returns (uint256 reward) {
        reward = _compound(user);
    }

    function pendingYield(address user) public view returns (uint256) {
        uint256 balance = stakedBalance[user];
        uint256 last = lastUpdate[user];

        if (balance == 0 || last == 0 || block.timestamp <= last) {
            return 0;
        }

        uint256 elapsed = block.timestamp - last;
        return (balance * rewardRate * elapsed) / 1e18;
    }

    function _compound(address user) internal returns (uint256 reward) {
        reward = pendingYield(user);
        if (reward > 0) {
            stakedBalance[user] += reward;
        }

        if (lastUpdate[user] == 0 && stakedBalance[user] == 0) {
            return reward;
        }

        lastUpdate[user] = block.timestamp;
        emit Compounded(user, reward, stakedBalance[user]);
    }
}
