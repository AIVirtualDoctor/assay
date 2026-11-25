// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice A minimal contract to attest in tests.
contract MockTarget {
    uint256 public value = 1;
}

/// @notice A second runtime, used to simulate code that changed after an attestation.
contract MockTargetB {
    uint256 public other = 2;

    function bump() external {
        other += 1;
    }
}
