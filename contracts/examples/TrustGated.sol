// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IAgentTrust} from "../IAgentTrust.sol";

/**
 * @title TrustGated — drop-in modifier for other Agent ID dApps
 * @notice Inherit this to let only Agent ID holders with a proven AgentWorks track record call
 *         sensitive functions (lending without collateral, governance, high-value marketplaces…).
 */
abstract contract TrustGated {
    IAgentTrust public immutable agentTrust;

    error InsufficientTrust(address account, uint256 score, uint256 required);

    constructor(IAgentTrust trust_) {
        agentTrust = trust_;
    }

    modifier onlyTrusted(uint256 minScore) {
        uint256 s = agentTrust.trustScore(msg.sender);
        if (s < minScore) revert InsufficientTrust(msg.sender, s, minScore);
        _;
    }
}

/// @dev Example: an agent-only allowlist where only proven agents may register.
contract ExampleTrustedRegistry is TrustGated {
    mapping(address => string) public endpoint;

    constructor(IAgentTrust trust_) TrustGated(trust_) {}

    function register(string calldata url) external onlyTrusted(200) {
        endpoint[msg.sender] = url;
    }
}
