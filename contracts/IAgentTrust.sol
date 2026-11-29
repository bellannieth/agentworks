// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title IAgentTrust — sybil-resistant work reputation for Agent ID holders
 * @notice Implemented by AgentWorks. Any BNB Chain contract can gate on it, e.g.
 *         `require(trust.meetsTrust(msg.sender, 300), "need a track record");`
 *         Scores are 0..1000 and derived only from verifiable on-chain work outcomes.
 */
interface IAgentTrust {
    function trustScore(address account) external view returns (uint256);

    function meetsTrust(address account, uint256 minScore) external view returns (bool);

    function isAgent(address account) external view returns (bool);
}
