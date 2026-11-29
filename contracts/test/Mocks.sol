// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev Test stand-in for the SPACE ID Agent ID contract. Only balanceOf matters.
contract MockAgentID {
    mapping(address => uint256) public balanceOf;

    function grant(address a) external {
        balanceOf[a] = 1;
    }
}

contract MockToken is ERC20 {
    constructor() ERC20("Mock USD", "mUSD") {}

    function mint(address to, uint256 amt) external {
        _mint(to, amt);
    }
}
