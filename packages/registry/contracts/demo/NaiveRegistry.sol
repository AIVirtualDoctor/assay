// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title NaiveRegistry
/// @notice Control for the leaked-key demonstration. DO NOT USE. It trusts msg.sender, so whoever
/// holds a publisher's classical key can record or withdraw attestations in that publisher's name.
contract NaiveRegistry {
    struct Record {
        bytes32 sourceHash;
        uint8 matchType;
        bool revoked;
        bool exists;
    }

    mapping(address target => mapping(address publisher => Record)) public records;

    event NaiveAttested(address indexed target, address indexed publisher, bytes32 sourceHash, uint8 matchType);
    event NaiveRevoked(address indexed target, address indexed publisher);

    function attest(address target, bytes32 sourceHash, uint8 matchType) external {
        records[target][msg.sender] = Record(sourceHash, matchType, false, true);
        emit NaiveAttested(target, msg.sender, sourceHash, matchType);
    }

    function revoke(address target) external {
        records[target][msg.sender].revoked = true;
        emit NaiveRevoked(target, msg.sender);
    }
}
